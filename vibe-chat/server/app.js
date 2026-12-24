// HTTP（静的ファイル・アップロード）と WebSocket を 1 つのポートで提供する
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Store } from './store.js';
import { Hub } from './hub.js';
import { handleUpload, serveFile } from './files.js';

const DIST = path.join(path.dirname(fileURLToPath(import.meta.url)), '../dist');
const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/main.js': ['main.js', 'text/javascript; charset=utf-8'],
  '/main.css': ['main.css', 'text/css; charset=utf-8'],
};
const CSP = [
  "default-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: https:", "connect-src 'self' ws: wss:",
  "frame-src 'self'", "object-src 'none'", "base-uri 'none'", "frame-ancestors 'self' https://*.github.dev https://github.dev",
].join('; ');

export function createApp(dataDir) {
  const hub = new Hub(new Store(dataDir));

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (req.method === 'POST' && url.pathname === '/api/upload') {
      handleUpload(req, res, url, hub).catch((e) => {
        console.error('[upload]', e);
        res.destroy();
      });
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405);
      return res.end();
    }
    if (url.pathname.startsWith('/files/')) return serveFile(req, res, url, hub);
    // ビルド時に内容ハッシュ付きの名前で出力される書体ファイル
    const font = /^\/fonts\/[\w-]+\.woff2$/.test(url.pathname);
    const entry = font ? [url.pathname.slice(1), 'font/woff2'] : Object.hasOwn(STATIC, url.pathname) && STATIC[url.pathname];
    if (!entry) {
      res.writeHead(404);
      return res.end('Not found');
    }
    fs.readFile(path.join(DIST, entry[0]), (err, body) => {
      if (err && font) {
        res.writeHead(404);
        return res.end('Not found');
      }
      if (err) {
        res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
        return res.end('フロントエンドが未ビルドです。npm start で起動してください。');
      }
      res.writeHead(200, { 'content-type': entry[1], 'cache-control': font ? 'public, max-age=31536000, immutable' : 'no-cache', 'x-content-type-options': 'nosniff', 'content-security-policy': CSP });
      res.end(body);
    });
  });

  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 8 * 1024 * 1024 });
  wss.on('connection', (ws) => {
    ws.alive = true;
    ws.on('pong', () => (ws.alive = true));
    ws.on('error', () => {}); // 直後に close が来るのでそこで後始末する
    hub.connect(ws);
  });
  // プロキシに切られないための定期 ping と、切断済み接続の検出
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.alive) {
        ws.terminate();
        continue;
      }
      ws.alive = false;
      ws.ping();
    }
  }, 25000);

  const close = () => {
    clearInterval(heartbeat);
    hub.stop();
    for (const ws of wss.clients) ws.terminate();
    server.closeAllConnections();
    return new Promise((r) => server.close(r));
  };
  return { server, hub, close };
}
