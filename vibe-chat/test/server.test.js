import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import * as Y from 'yjs';
import { cleanName, countChars, nameError } from '../shared/name.js';
import { zoneAt } from '../shared/plaza.js';
import { createApp } from '../server/app.js';

const b64 = (u) => Buffer.from(u).toString('base64');
const unb64 = (s) => new Uint8Array(Buffer.from(s, 'base64'));

async function boot(t, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vibe-'))) {
  const app = createApp(dir);
  await new Promise((r) => app.server.listen(0, r));
  const port = app.server.address().port;
  let closed = false;
  const close = async () => {
    if (!closed) await app.close();
    closed = true;
  };
  t.after(close);
  return { ...app, close, dir, port, http: `http://localhost:${port}` };
}

async function client(app, name, token) {
  const ws = new WebSocket(`ws://localhost:${app.port}/ws`);
  const events = [];
  const waits = [];
  const pending = new Map();
  let seq = 0;
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.t === 'ack') return m.ok ? pending.get(m.id).resolve(m.data) : pending.get(m.id).reject(new Error(m.error));
    events.push(m);
    for (const w of [...waits]) if (w.fn(m)) (waits.splice(waits.indexOf(w), 1), w.resolve(m));
  });
  await new Promise((r) => ws.on('open', r));
  const req = (t, p) =>
    new Promise((resolve, reject) => {
      pending.set(++seq, { resolve, reject });
      ws.send(JSON.stringify({ t, id: seq, p }));
    });
  const wait = (fn) => {
    const hit = events.find(fn);
    if (hit) return Promise.resolve(hit);
    return new Promise((resolve, reject) => {
      waits.push({ fn, resolve });
      setTimeout(() => reject(new Error('イベントが届きません')), 3000).unref();
    });
  };
  const c = { ws, req, wait, events };
  if (name || token) Object.assign(c, await req(token ? 'auth' : 'join', token ? { token } : { name }));
  return c;
}

test('未認証の操作と重複した名前を拒否する', async (t) => {
  const app = await boot(t);
  const anon = await client(app);
  await assert.rejects(anon.req('history', { channelId: 'general' }), /認証/);
  await client(app, 'Aki');
  await assert.rejects(anon.req('join', { name: 'aki' }), /すでに使われています/);
  await assert.rejects(anon.req('constructor', {}), /不明な操作/);
});

test('グループ・スレッド・リアクション・編集・削除', async (t) => {
  const app = await boot(t);
  const [a, b] = [await client(app, 'Aki'), await client(app, 'Bon')];
  await a.req('send', { channelId: 'general', text: 'こんにちは @Bon' });
  const got = await b.wait((e) => e.t === 'message');
  assert.equal(got.mention, true);
  const id = got.message.id;
  await b.req('send', { channelId: 'general', parentId: id, text: '返信' });
  const root = await a.wait((e) => e.t === 'message:update' && e.message.thread);
  assert.equal(root.message.thread.count, 1);
  assert.equal((await a.req('thread', { channelId: 'general', rootId: id })).length, 1);
  assert.equal((await a.req('history', { channelId: 'general' })).messages.length, 1);
  await b.req('react', { channelId: 'general', id, emoji: '👍' });
  await a.wait((e) => e.t === 'message:update' && e.message.reactions['👍']?.length === 1);
  await assert.rejects(b.req('edit', { channelId: 'general', id, text: 'x' }), /自分のメッセージ/);
  await a.req('delete', { channelId: 'general', id });
  assert.equal((await b.req('history', { channelId: 'general' })).messages[0].deleted, true);
});

test('DM と非公開グループは部外者に届かず、操作もできない', async (t) => {
  const app = await boot(t);
  const [a, b, c] = [await client(app, 'Aki'), await client(app, 'Bon'), await client(app, 'Chi')];
  const dm = await a.req('dm', { userId: b.me });
  const priv = await a.req('channel:create', { name: '秘密', private: true, members: [b.me] });
  for (const channelId of [dm.id, priv.id]) {
    await a.req('send', { channelId, text: '内緒' });
    await b.wait((e) => e.t === 'message' && e.message.channelId === channelId);
    for (const op of ['history', 'send', 'typing', 'channel:files', 'doc:create']) {
      await assert.rejects(c.req(op, { channelId, text: 'x' }), /見つかりません/, op);
    }
  }
  const doc = await a.req('doc:create', { channelId: priv.id, title: '極秘' });
  await assert.rejects(c.req('doc:open', { docId: doc.id }), /見つかりません/);
  const up = await fetch(`${app.http}/api/upload?channel=${priv.id}&name=a.txt`, { method: 'POST', headers: { 'x-token': c.token }, body: 'x' });
  assert.equal(up.status, 403);
  assert.equal(c.events.some((e) => JSON.stringify(e).match(/内緒|極秘|秘密/)), false);
});

test('未読数は既読位置から計算され、長い名前へのメンションと混同しない', async (t) => {
  const app = await boot(t);
  const a = await client(app, 'Aki');
  const b = await client(app, '田中');
  await client(app, '田中太郎');
  b.ws.close();
  await a.wait((e) => e.t === 'user' && e.user.id === b.me && e.user.presence === 'offline');
  await a.req('send', { channelId: 'general', text: '@田中太郎 さん' });
  await a.req('send', { channelId: 'general', text: '@田中 さん' });
  const again = await client(app, null, b.token);
  assert.deepEqual(again.unread.general, { count: 2, mention: 1 });
  await again.req('read', { channelId: 'general' });
  assert.deepEqual((await client(app, null, b.token)).unread, {});
});

test('フローとカスタムステータスを共有し、期限が来たら解除される', async (t) => {
  const app = await boot(t);
  const [a, b] = [await client(app, 'Aki'), await client(app, 'Bon')];
  await a.req('status', { emoji: '🏠', text: '在宅' });
  await b.wait((e) => e.t === 'user' && e.user.status?.text === '在宅');
  await a.req('flow', { mode: 'focus', topic: '提案書', minutes: 25 });
  const ev = await b.wait((e) => e.t === 'user' && e.user.flow);
  assert.equal(ev.user.flow.mute, true);
  assert.equal('token' in ev.user, false);
  app.hub.db.users[a.me].flow.until = Date.now() - 1;
  app.hub.expireFlows();
  await b.wait((e) => e.t === 'user' && e.user.id === a.me && e.user.status && !e.user.flow && b.events.indexOf(e) > b.events.indexOf(ev));
  await assert.rejects(a.req('flow', { mode: 'toString' }), /不明なフロー/);
});

test('ファイル共有: 実況・配信・Range・安全なヘッダー・サイズ上限', async (t) => {
  const app = await boot(t);
  const [a, b] = [await client(app, 'Aki'), await client(app, 'Bon')];
  const post = (name, body, headers = {}) =>
    fetch(`${app.http}/api/upload?channel=general&name=${encodeURIComponent(name)}`, { method: 'POST', headers: { 'x-token': a.token, ...headers }, body });
  assert.equal((await post('メモ.html', '<script>alert(1)</script>')).status, 200);
  await b.wait((e) => e.t === 'upload' && e.upload.state === 'done');
  const { message } = await b.wait((e) => e.t === 'message');
  const res = await fetch(`${app.http}/files/${message.files[0].id}`);
  assert.match(res.headers.get('content-type'), /text\/plain/);
  assert.match(res.headers.get('content-security-policy'), /sandbox/);
  const part = await fetch(`${app.http}/files/${message.files[0].id}`, { headers: { range: 'bytes=0-7' } });
  assert.equal(part.status, 206);
  assert.equal(await part.text(), '<script>');
  assert.equal((await fetch(`${app.http}/files/..%2fdb.json`)).status, 404);
  assert.equal((await post('x', 'x', { 'x-token': 'bad' })).status, 401);
  assert.equal((await post('big.bin', new Uint8Array(51 * 1024 * 1024))).status, 413);
  await a.req('delete', { channelId: 'general', id: message.id });
  assert.equal((await fetch(`${app.http}/files/${message.files[0].id}`)).status, 404);
});

test('ドキュメント: 同時編集が収束し、切断中の編集と再起動後も失われない', async (t) => {
  const app = await boot(t);
  const [a, b] = [await client(app, 'Aki'), await client(app, 'Bon')];
  const { id: docId } = await a.req('doc:create', { channelId: 'general', title: '議事録' });
  const open = async (c, ydoc = new Y.Doc()) => {
    const r = await c.req('doc:open', { docId, sv: b64(Y.encodeStateVector(ydoc)) });
    Y.applyUpdate(ydoc, unb64(r.update), 'remote');
    await c.req('doc:update', { docId, update: b64(Y.encodeStateAsUpdate(ydoc, unb64(r.sv))) });
    c.ws.on('message', (raw) => {
      const m = JSON.parse(raw);
      if (m.t === 'doc:update') Y.applyUpdate(ydoc, unb64(m.update), 'remote');
    });
    return ydoc;
  };
  const [da, db] = [await open(a), await open(b)];
  const send = (c, d) => d.on('update', (u, o) => o !== 'remote' && c.ws.readyState === 1 && c.req('doc:update', { docId, update: b64(u) }));
  send(a, da);
  send(b, db);
  for (let i = 0; i < 20; i++) {
    da.getText('content').insert(0, 'A');
    db.getText('content').insert(db.getText('content').length, 'B');
  }
  await Promise.all([a.req('ping'), b.req('ping')]);
  await Promise.all([a.req('ping'), b.req('ping')]);
  const text = da.getText('content').toString();
  assert.equal(text, db.getText('content').toString());
  assert.equal(text.length, 40);

  a.ws.close();
  da.getText('content').insert(0, 'オフライン');
  const a2 = await client(app, null, a.token);
  await open(a2, da);
  await a2.req('ping');
  await b.req('ping');
  assert.ok(db.getText('content').toString().startsWith('オフライン'));

  await app.close();
  const app2 = await boot(t, app.dir);
  const a3 = await client(app2, null, a.token);
  assert.equal((await open(a3)).getText('content').toString().length, 45);
  assert.equal((await a3.req('history', { channelId: 'general' })).messages[0].docId, docId);
});

test('ルーレット: 全員に同じ結果が届き、部外者は候補にも回す側にもなれない', async (t) => {
  const app = await boot(t);
  const [a, b, c] = [await client(app, 'Aki'), await client(app, 'Bon'), await client(app, 'Chi')];
  await a.req('roulette', { channelId: 'general', title: 'ランチ', options: ['寿司', '寿司', 'カレー', ' '] });
  const [ea, eb] = await Promise.all([a, b].map((x) => x.wait((e) => e.t === 'message')));
  assert.deepEqual(ea.message.roulette, eb.message.roulette);
  assert.deepEqual(ea.message.roulette.options.map((o) => o.label), ['寿司', 'カレー']);
  await assert.rejects(a.req('roulette', { channelId: 'general', options: ['ひとつ'] }), /2 つ以上/);
  const priv = await a.req('channel:create', { name: '秘密', private: true, members: [b.me] });
  await a.req('roulette', { channelId: priv.id, members: [a.me, b.me, c.me] });
  const p = await b.wait((e) => e.t === 'message' && e.message.channelId === priv.id);
  assert.equal(p.message.roulette.options.some((o) => o.userId === c.me), false);
  await assert.rejects(c.req('roulette', { channelId: priv.id, options: ['1', '2'] }), /見つかりません/);
  await assert.rejects(c.req('cheer', { channelId: priv.id, emoji: '🎉' }), /見つかりません/);
});

test('広場: 移動は範囲内に収まり、フローを変えるとそのエリアへ移る。連打は制限される', async (t) => {
  const app = await boot(t);
  const [a, b] = [await client(app, 'Aki'), await client(app, 'Bon')];
  assert.ok(b.spots[a.me]);
  await a.wait((e) => e.t === 'spot' && e.userId === b.me); // 後から来た人が先にいた人にも見える
  await a.req('plaza:move', { x: 999, y: -5 });
  const mv = await b.wait((e) => e.t === 'spot' && e.userId === a.me && e.x === 97);
  assert.deepEqual([mv.x, mv.y], [97, 6]);
  await assert.rejects(a.req('plaza:move', { x: 'a', y: 1 }), /移動先/);
  await a.req('flow', { mode: 'break' });
  await b.wait((e) => e.t === 'spot' && zoneAt(e) === 'break');
  await a.req('plaza:five', { userId: b.me });
  await b.wait((e) => e.t === 'plaza:five' && e.to === b.me);
  await Promise.all(Array.from({ length: 100 }, () => a.req('cheer', { channelId: 'general', emoji: '🎉' })));
  await b.req('ping');
  const got = b.events.filter((e) => e.t === 'cheer').length;
  assert.ok(got > 0 && got <= 45, `${got} 件届いた`);
});

test('名前は見た目の文字数で20文字まで。画面とサーバーで同じ数え方をする', async (t) => {
  const app = await boot(t);
  const family = '👨\u200d👩\u200d👧\u200d👦';
  assert.equal(countChars(family), 1);
  assert.equal(nameError(cleanName('か\u3099'.repeat(20))), null);
  for (const [i, ch] of ['a', '漢', family].entries()) {
    await assert.rejects(client(app, ch.repeat(21)), /20文字まで/);
    const c = await client(app, ch.repeat(20));
    assert.equal(c.users.find((u) => u.id === c.me).name, ch.repeat(20), `${i}`);
  }
  await assert.rejects(client(app, `a${'\u0301'.repeat(5000)}`), /20文字まで/);
  await client(app, 'が');
  await assert.rejects(client(app, 'か\u3099'), /すでに使われています/);
});

test('改名: 全員に届き、メンションの宛先は改名後も変わらず、空いた名前を使った人に移らない', async (t) => {
  const app = await boot(t);
  const [a, b] = [await client(app, 'Aki'), await client(app, 'Bon')];
  await a.req('send', { channelId: 'general', text: '@Bon よろしく' });
  await assert.rejects(b.req('rename', { name: 'aki' }), /すでに使われています/);
  await assert.rejects(b.req('rename', { name: '  ' }), /入力してください/);
  await assert.rejects(b.req('rename', { name: 'あ'.repeat(21) }), /20文字まで/);
  await b.req('rename', { name: 'BON' }); // 自分の名前の表記変更はできる
  await b.req('rename', { name: '盆' });
  const ev = await a.wait((e) => e.t === 'user' && e.user.name === '盆');
  assert.equal(ev.user.id, b.me);
  const c = await client(app, 'Bon');
  const { messages } = await c.req('history', { channelId: 'general' });
  assert.deepEqual(messages[0].mentions, [['Bon', b.me]]);
  await a.req('edit', { channelId: 'general', id: messages[0].id, text: '@Bon よろしくね' });
  assert.deepEqual((await c.req('history', { channelId: 'general' })).messages[0].mentions, [['Bon', b.me]]);

  // 宛先を記録していない以前のデータも、起動時に補われる
  delete app.hub.db.messages.general[0].mentions;
  app.hub.db.messages.general[0].text = '@盆 どうも';
  await app.close();
  const app2 = await boot(t, app.dir);
  const b2 = await client(app2, null, b.token);
  assert.equal(b2.users.find((u) => u.id === b.me).name, '盆');
  assert.deepEqual((await b2.req('history', { channelId: 'general' })).messages[0].mentions, [['盆', b.me]]);
});

test('グループ DM は3人まで。1対1の DM とは別の会話で、部外者には見えない', async (t) => {
  const app = await boot(t);
  const [a, b, c, d] = [await client(app, 'Aki'), await client(app, 'Bon'), await client(app, 'Chi'), await client(app, 'Dai')];
  const one = await a.req('dm', { userId: b.me });
  assert.equal((await b.req('dm', { userIds: [a.me] })).id, one.id);
  const group = await a.req('dm', { userIds: [b.me, c.me] });
  assert.notEqual(group.id, one.id);
  assert.equal(group.members.length, 3);
  assert.equal((await c.req('dm', { userIds: [a.me, b.me, b.me] })).id, group.id);
  await assert.rejects(a.req('dm', { userIds: [b.me, c.me, d.me] }), /3人まで/);
  for (const userIds of [[], [a.me], [a.me, b.me], ['toString'], [[b.me]]]) await assert.rejects(a.req('dm', { userIds }), /相手が見つかりません/);
  await a.req('send', { channelId: group.id, text: '三人の内緒' });
  await a.req('send', { channelId: one.id, text: '二人の内緒' });
  for (const x of [b, c]) assert.equal((await x.wait((e) => e.t === 'message' && e.message.channelId === group.id)).mention, true);
  await assert.rejects(d.req('history', { channelId: group.id }), /見つかりません/);
  await assert.rejects(c.req('history', { channelId: one.id }), /見つかりません/);
  assert.equal(JSON.stringify(d.events).includes('内緒'), false);
  assert.equal(JSON.stringify(c.events).includes('二人の内緒'), false);
});

test('削除したメッセージと返信は本文なしで残り、返信件数には数えない', async (t) => {
  const app = await boot(t);
  const a = await client(app, 'Aki');
  await a.req('send', { channelId: 'general', text: '親' });
  const get = async () => (await a.req('history', { channelId: 'general' })).messages[0];
  const { id } = await get();
  for (const text of ['返信1', '返信2']) await a.req('send', { channelId: 'general', parentId: id, text });
  const replies = () => a.req('thread', { channelId: 'general', rootId: id });
  await a.req('delete', { channelId: 'general', id: (await replies())[0].id });
  assert.deepEqual((await replies()).map((m) => [!!m.deleted, m.text]), [[true, ''], [false, '返信2']]);
  assert.equal((await get()).thread.count, 1);
  await a.req('send', { channelId: 'random', text: '消す' });
  const lone = (await a.req('history', { channelId: 'random' })).messages[0];
  await a.req('delete', { channelId: 'random', id: lone.id });
  const [gone] = (await a.req('history', { channelId: 'random' })).messages;
  assert.deepEqual([gone.deleted, gone.text], [true, '']);
  await assert.rejects(a.req('edit', { channelId: 'random', id: lone.id, text: 'x' }), /自分のメッセージ/);
});
