// ファイルのアップロード（進捗をチャンネルへ実況）と配信
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export const MAX_FILE_SIZE = 50 * 1024 * 1024;

// ブラウザ申告の MIME は信用せず拡張子から決める。HTML などは text/plain にして実行させない
const MIME = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', svg: 'image/svg+xml',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4',
  pdf: 'application/pdf',
};
const TEXT_EXT = new Set(('txt md markdown csv tsv json yaml yml toml ini log xml html htm css scss js mjs cjs jsx ts tsx ' +
  'py rb go rs java kt c h cpp hpp cs php sh sql swift vue svelte').split(' '));

export function classify(name) {
  const ext = path.extname(name).slice(1).toLowerCase();
  if (TEXT_EXT.has(ext)) return { mime: 'text/plain; charset=utf-8', kind: ext === 'md' || ext === 'markdown' ? 'markdown' : 'text' };
  const mime = MIME[ext];
  if (!mime) return { mime: 'application/octet-stream', kind: 'other' };
  return { mime, kind: ext === 'pdf' ? 'pdf' : mime.split('/')[0] };
}

const json = (res, status, body, headers = {}) => {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', ...headers });
  res.end(JSON.stringify(body));
};

export async function handleUpload(req, res, url, hub) {
  const reject = (status, error) => {
    req.resume();
    json(res, status, { error }, { connection: 'close' });
  };
  const user = hub.userByToken(req.headers['x-token']);
  if (!user) return reject(401, '認証されていません');
  const channelId = url.searchParams.get('channel');
  const parentId = url.searchParams.get('parent') || null;
  if (!hub.canAccess(user.id, channelId)) return reject(403, 'このチャンネルには投稿できません');
  if (parentId && !hub.findRoot(channelId, parentId)) return reject(404, 'スレッドが見つかりません');
  const name = (url.searchParams.get('name') || 'file').replace(/[\u0000-\u001f/\\]/g, '_').slice(0, 200);
  const total = Number(req.headers['content-length']) || 0;
  const tooLarge = `ファイルは ${MAX_FILE_SIZE / 1024 / 1024}MB までです`;
  if (total > MAX_FILE_SIZE) return reject(413, tooLarge);

  const id = randomUUID();
  const dest = path.join(hub.store.uploadDir, id);
  const live = (state, loaded) =>
    hub.toChannel(channelId, { t: 'upload', upload: { id, userId: user.id, channelId, parentId, name, total, loaded, state } });

  let loaded = 0;
  let lastSent = 0;
  const meter = new Transform({
    transform(chunk, _enc, cb) {
      loaded += chunk.length;
      if (loaded > MAX_FILE_SIZE) return cb(Object.assign(new Error(tooLarge), { status: 413 }));
      if (Date.now() - lastSent > 120) {
        lastSent = Date.now();
        live('progress', loaded);
      }
      cb(null, chunk);
    },
  });
  live('progress', 0);
  try {
    await pipeline(req, meter, fs.createWriteStream(dest));
  } catch (e) {
    await fs.promises.rm(dest, { force: true });
    live('error', loaded);
    if (!res.headersSent && !res.destroyed) json(res, e.status || 500, { error: e.status ? e.message : 'アップロードに失敗しました' });
    return;
  }
  const file = { id, name, size: loaded, kind: classify(name).kind, userId: user.id, channelId };
  hub.store.db.files[id] = file;
  live('done', loaded);
  // アップロード中にチャンネルから抜けた場合などは投稿しない
  hub.postMessage(user.id, channelId, { text: '', parentId, fileIds: [id] });
  json(res, 200, { file });
}

export function serveFile(req, res, url, hub) {
  // ID は推測不能な UUID。リンクを知っている人だけが開ける
  const file = hub.store.db.files[url.pathname.split('/')[2]];
  const full = file && path.join(hub.store.uploadDir, file.id);
  if (!file || !fs.existsSync(full)) {
    res.writeHead(404);
    return res.end('Not found');
  }
  const { mime, kind } = classify(file.name);
  const inline = kind !== 'other' && !url.searchParams.has('dl');
  const headers = {
    'content-type': mime,
    'content-disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.name).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16))}`,
    'x-content-type-options': 'nosniff',
    'cache-control': 'private, max-age=3600',
    'accept-ranges': 'bytes',
  };
  // SVG を直接開いてもスクリプトが動かないようにする（PDF は sandbox だと表示できない）
  if (kind !== 'pdf') headers['content-security-policy'] = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; media-src 'self'; sandbox";

  const size = fs.statSync(full).size;
  const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
  let opts = {};
  if (m && size > 0) {
    const start = Number(m[1]);
    const end = Math.min(m[2] ? Number(m[2]) : size - 1, size - 1);
    if (start > end) {
      res.writeHead(416, { 'content-range': `bytes */${size}` });
      return res.end();
    }
    opts = { start, end };
    res.writeHead(206, { ...headers, 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': end - start + 1 });
  } else {
    res.writeHead(200, { ...headers, 'content-length': size });
  }
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(full, opts).on('error', () => res.destroy()).pipe(res);
}
