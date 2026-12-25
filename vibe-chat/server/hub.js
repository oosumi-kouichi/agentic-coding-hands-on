// チャットの中枢: 接続管理・権限チェック・WebSocket メッセージの処理
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID, randomBytes, randomInt } from 'node:crypto';
import { CHEERS, FLOW_MODES } from '../shared/flow.js';
import { DM_MAX, cleanName, mentionPattern, nameError } from '../shared/name.js';
import { homeSpot, zoneAt } from '../shared/plaza.js';
import { DocRooms } from './docs.js';

class UserError extends Error {}
const fail = (msg) => {
  throw new UserError(msg);
};
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const COLORS = ['#ff8a5c', '#ffd166', '#7bd88f', '#5cc8ff', '#b79cff', '#ff7eb6', '#4fd1c5', '#f2a65a'];
const PAGE = 50;

export class Hub {
  constructor(store) {
    this.store = store;
    this.conns = new Set();
    this.viewers = new Map(); // fileId -> Set<conn>
    this.spots = new Map(); // userId -> 広場での位置（保存しない）
    this.docs = new DocRooms(store, (docId) => this.broadcastDoc(docId));
    // 宛先を記録していない古いメッセージを補う（改名後も宛先がわかるように）
    for (const list of Object.values(this.db.messages)) for (const m of list) m.mentions ??= this.findMentions(m.text);
    store.beforeFlush = () => this.docs.persistAll();
    this.flowTimer = setInterval(() => this.expireFlows(), 2000);
  }

  get db() {
    return this.store.db;
  }

  stop() {
    clearInterval(this.flowTimer);
    this.store.flush();
  }

  // ---- 参照・権限 ----
  userByToken(token) {
    return token ? Object.values(this.db.users).find((u) => u.token === token) : undefined;
  }

  canAccess(userId, channelId) {
    const ch = Object.hasOwn(this.db.channels, channelId) ? this.db.channels[channelId] : null;
    return !!ch && (ch.type === 'public' || ch.members.includes(userId));
  }

  need(conn, channelId) {
    if (!this.canAccess(conn.userId, channelId)) fail('チャンネルが見つかりません');
    return this.db.channels[channelId];
  }

  needDoc(conn, docId) {
    const doc = Object.hasOwn(this.db.docs, docId) ? this.db.docs[docId] : null;
    if (!doc || !this.canAccess(conn.userId, doc.channelId)) fail('ドキュメントが見つかりません');
    return doc;
  }

  list(channelId) {
    return (this.db.messages[channelId] ??= []);
  }

  findRoot(channelId, id) {
    return this.list(channelId).find((m) => m.id === id && !m.parentId && !m.deleted);
  }

  ownMessage(conn, { channelId, id }) {
    this.need(conn, channelId);
    const m = this.list(channelId).find((x) => x.id === id && !x.deleted);
    if (!m || m.userId !== conn.userId) fail('自分のメッセージだけ操作できます');
    return m;
  }

  presence(userId) {
    const mine = [...this.conns].filter((c) => c.userId === userId);
    if (!mine.length) return 'offline';
    return mine.some((c) => c.active) ? 'online' : 'away';
  }

  publicUser(u) {
    const { token, ...rest } = u;
    return { ...rest, presence: this.presence(u.id) };
  }

  /** 削除済みの返信も「削除されました」と表示するため含める */
  replies(channelId, rootId) {
    return this.list(channelId).filter((m) => m.parentId === rootId);
  }

  view(m) {
    const { fileIds, ...rest } = m;
    const out = { ...rest, files: (fileIds || []).map((id) => this.db.files[id]).filter(Boolean) };
    if (!m.parentId) {
      const r = this.replies(m.channelId, m.id);
      const live = r.filter((x) => !x.deleted);
      if (r.length) out.thread = { count: live.length, lastTs: (live.at(-1) || r.at(-1)).ts, users: [...new Set(live.map((x) => x.userId))] };
    }
    return out;
  }

  /**
   * 本文中のメンションを [書かれている名前, userId] の組で返す。
   * 投稿時に宛先を固定しておくことで、改名しても、空いた名前を別の人が使っても宛先が変わらない。
   */
  findMentions(text, prev = []) {
    if (!text?.includes('@')) return [];
    const ids = new Map([...Object.values(this.db.users).map((u) => [u.name, u.id]), ...prev]);
    if (!ids.size) return [];
    const found = new Set([...text.matchAll(mentionPattern(ids.keys()))].map((x) => x[1]));
    return [...found].map((name) => [name, ids.get(name)]);
  }

  /** 表示名として使えるかを確かめ、整えた名前を返す */
  needName(raw, userId) {
    const name = cleanName(raw);
    const error = nameError(name);
    if (error) fail(error);
    const key = name.toLowerCase();
    if (Object.values(this.db.users).some((u) => u.id !== userId && cleanName(u.name).toLowerCase() === key)) fail('その名前はすでに使われています');
    return name;
  }

  /** このメッセージをユーザーに知らせるべきか（未読数・通知の判定） */
  relevance(userId, m) {
    if (m.userId === userId || m.deleted) return { notify: false, mention: false };
    const isDm = this.db.channels[m.channelId].type === 'dm';
    const mention = isDm || m.mentions.some(([, id]) => id === userId);
    let notify = true;
    if (m.parentId && !mention) {
      notify = this.list(m.channelId).some((x) => x.userId === userId && (x.id === m.parentId || x.parentId === m.parentId));
    }
    return { notify, mention };
  }

  unread(user) {
    const out = {};
    for (const ch of Object.values(this.db.channels)) {
      if (!this.canAccess(user.id, ch.id)) continue;
      const since = this.db.reads[user.id]?.[ch.id] ?? user.createdAt;
      const list = this.list(ch.id);
      let count = 0;
      let mention = 0;
      for (let i = list.length - 1; i >= 0 && list[i].ts > since; i--) {
        const r = this.relevance(user.id, list[i]);
        if (r.notify) count++;
        if (r.mention) mention++;
      }
      if (count) out[ch.id] = { count, mention };
    }
    return out;
  }

  // ---- 配信 ----
  toAll(msg) {
    for (const c of this.conns) if (c.userId) c.send(msg);
  }

  toChannel(channelId, msg, except) {
    for (const c of this.conns) if (c !== except && c.userId && this.canAccess(c.userId, channelId)) c.send(msg);
  }

  broadcastUser(userId) {
    this.toAll({ t: 'user', user: this.publicUser(this.db.users[userId]) });
  }

  broadcastDoc(docId) {
    const doc = this.docs.meta(docId);
    this.toChannel(doc.channelId, { t: 'doc:meta', doc });
  }

  broadcastViewers(fileId) {
    const file = this.db.files[fileId];
    const set = this.viewers.get(fileId) || new Set();
    if (file) this.toChannel(file.channelId, { t: 'file:viewers', fileId, users: [...new Set([...set].map((c) => c.userId))] });
  }

  stopViewing(conn) {
    for (const [fileId, set] of this.viewers) {
      if (!set.delete(conn)) continue;
      if (!set.size) this.viewers.delete(fileId);
      this.broadcastViewers(fileId);
    }
  }

  updated(m) {
    this.toChannel(m.channelId, { t: 'message:update', message: this.view(m) });
  }

  postMessage(userId, channelId, { text = '', parentId = null, fileIds = [], docId = null, roulette = null }) {
    if (!this.canAccess(userId, channelId)) return null;
    const m = { id: randomUUID(), channelId, userId, text, ts: this.store.now(), parentId, fileIds, docId, roulette, reactions: {}, mentions: this.findMentions(text) };
    this.list(channelId).push(m);
    (this.db.reads[userId] ??= {})[channelId] = m.ts;
    this.store.save();
    const message = this.view(m);
    for (const c of this.conns) {
      if (c.userId && this.canAccess(c.userId, channelId)) c.send({ t: 'message', message, ...this.relevance(c.userId, m) });
    }
    const root = parentId && this.findRoot(channelId, parentId);
    if (root) this.updated(root);
    return m;
  }

  spotOf(user) {
    return this.spots.get(user.id) || homeSpot(user.flow?.mode, user.id);
  }

  moveTo(userId, spot, except) {
    this.spots.set(userId, spot);
    for (const c of this.conns) if (c.userId && c !== except) c.send({ t: 'spot', userId, ...spot });
  }

  /** 連打系の操作を 1 接続あたり毎秒 max 回までに抑える */
  allow(conn, max) {
    const sec = Math.floor(Date.now() / 1000);
    if (conn.sec !== sec) Object.assign(conn, { sec, hits: 0 });
    return ++conn.hits <= max;
  }

  setFlow(user, flow) {
    const mode = flow?.mode || null;
    const spot = zoneAt(this.spotOf(user)) === mode ? this.spotOf(user) : homeSpot(mode, user.id);
    const prev = user.flow;
    user.flow = flow;
    if (flow) {
      const same = prev && prev.mode === flow.mode && prev.topic === flow.topic;
      if (!same) {
        const entry = { id: randomUUID(), userId: user.id, mode: flow.mode, topic: flow.topic, ts: Date.now() };
        this.db.flowLog = [entry, ...this.db.flowLog].slice(0, 50);
        this.toAll({ t: 'flow:log', entry });
      }
    }
    this.store.save();
    this.broadcastUser(user.id);
    this.moveTo(user.id, spot);
  }

  expireFlows() {
    for (const u of Object.values(this.db.users)) {
      if (u.flow?.until && u.flow.until <= Date.now()) this.setFlow(u, null);
    }
  }

  // ---- 接続 ----
  connect(ws) {
    const conn = {
      ws,
      userId: null,
      active: true,
      send: (msg) => ws.readyState === 1 && ws.send(JSON.stringify(msg)),
    };
    this.conns.add(conn);
    ws.on('message', (raw) => this.receive(conn, raw));
    ws.on('close', () => {
      this.conns.delete(conn);
      this.docs.closeAll(conn);
      this.stopViewing(conn);
      const user = this.db.users[conn.userId];
      if (user) {
        user.lastSeen = Date.now();
        this.store.save();
        this.broadcastUser(user.id);
      }
    });
  }

  receive(conn, raw) {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;
    const reply = (body) => msg.id && conn.send({ t: 'ack', id: msg.id, ...body });
    try {
      const handler = Object.hasOwn(handlers, msg.t) ? handlers[msg.t] : fail('不明な操作です');
      if (!conn.userId && !['join', 'auth', 'ping'].includes(msg.t)) fail('認証されていません');
      reply({ ok: true, data: handler.call(this, conn, msg.p || {}) });
    } catch (e) {
      if (!(e instanceof UserError)) console.error(`[${msg.t}]`, e);
      reply({ ok: false, error: e instanceof UserError ? e.message : 'サーバーエラーが発生しました' });
    }
  }

  login(conn, user) {
    conn.userId = user.id;
    this.broadcastUser(user.id);
    this.moveTo(user.id, this.spotOf(user)); // 先にいる人の広場にも現れるように
    const mine = (x) => this.canAccess(user.id, x);
    return {
      token: user.token,
      me: user.id,
      users: Object.values(this.db.users).map((u) => this.publicUser(u)),
      channels: Object.values(this.db.channels).filter((c) => mine(c.id)),
      docs: Object.values(this.db.docs).filter((d) => mine(d.channelId)).map((d) => this.docs.meta(d.id)),
      unread: this.unread(user),
      flowLog: this.db.flowLog,
      spots: Object.fromEntries(Object.values(this.db.users).map((u) => [u.id, this.spotOf(u)])),
    };
  }
}

// クライアントからの操作。this は Hub、戻り値がそのまま応答になる
const handlers = {
  ping() {},

  join(conn, p) {
    const name = this.needName(p.name);
    const users = Object.values(this.db.users);
    const user = {
      id: randomUUID(),
      token: randomBytes(24).toString('base64url'),
      name,
      avatar: str(p.avatar, 16) || '🙂',
      color: COLORS[users.length % COLORS.length],
      status: null,
      flow: null,
      createdAt: Date.now(),
      lastSeen: Date.now(),
    };
    this.db.users[user.id] = user;
    this.store.save();
    return this.login(conn, user);
  },

  auth(conn, p) {
    return this.login(conn, this.userByToken(p.token) || fail('ログイン情報が見つかりません'));
  },

  active(conn, p) {
    if (conn.active === !!p.active) return;
    conn.active = !!p.active;
    this.broadcastUser(conn.userId);
  },

  // ---- 名前 / ステータス / フロー ----
  rename(conn, p) {
    this.db.users[conn.userId].name = this.needName(p.name, conn.userId);
    this.store.save();
    this.broadcastUser(conn.userId);
  },

  status(conn, p) {
    const text = str(p.text, 60);
    const emoji = str(p.emoji, 16);
    this.db.users[conn.userId].status = text || emoji ? { emoji: emoji || '💬', text } : null;
    this.store.save();
    this.broadcastUser(conn.userId);
  },

  flow(conn, p) {
    const user = this.db.users[conn.userId];
    if (!p.mode) return this.setFlow(user, null);
    if (!Object.hasOwn(FLOW_MODES, p.mode)) fail('不明なフローです');
    const minutes = Math.min(Math.max(Number(p.minutes) || 0, 0), 24 * 60);
    this.setFlow(user, {
      mode: p.mode,
      topic: str(p.topic, 60),
      mute: !!FLOW_MODES[p.mode].mute || !!p.mute,
      since: Date.now(),
      until: minutes ? Date.now() + minutes * 60000 : null,
      channelId: p.channelId ? this.need(conn, p.channelId).id : null,
      docId: p.docId ? this.needDoc(conn, p.docId).id : null,
    });
  },

  // ---- チャンネル ----
  'channel:create'(conn, p) {
    const name = str(p.name, 40) || fail('グループ名を入力してください');
    const members = [...new Set([conn.userId, ...(Array.isArray(p.members) ? p.members : [])])].filter((id) => Object.hasOwn(this.db.users, id));
    const ch = {
      id: randomUUID(),
      type: p.private ? 'private' : 'public',
      name,
      topic: str(p.topic, 100),
      members: p.private ? members : [],
      createdBy: conn.userId,
      createdAt: Date.now(),
    };
    this.db.channels[ch.id] = ch;
    this.store.save();
    this.toChannel(ch.id, { t: 'channel', channel: ch });
    return ch;
  },

  'channel:invite'(conn, p) {
    const ch = this.need(conn, p.channelId);
    if (ch.type !== 'private' || !Array.isArray(p.members)) fail('このチャンネルには追加できません');
    ch.members = [...new Set([...ch.members, ...p.members.filter((id) => Object.hasOwn(this.db.users, id))])];
    this.store.save();
    this.toChannel(ch.id, { t: 'channel', channel: ch });
    for (const d of Object.values(this.db.docs)) if (d.channelId === ch.id) this.broadcastDoc(d.id);
  },

  'channel:leave'(conn, p) {
    const ch = this.need(conn, p.channelId);
    if (ch.type !== 'private') fail('このチャンネルからは退出できません');
    ch.members = ch.members.filter((id) => id !== conn.userId);
    this.store.save();
    for (const c of this.conns) {
      if (c.userId !== conn.userId) continue;
      for (const d of Object.values(this.db.docs)) if (d.channelId === ch.id) this.docs.close(c, d.id);
      c.send({ t: 'channel:gone', channelId: ch.id });
    }
    this.toChannel(ch.id, { t: 'channel', channel: ch });
  },

  dm(conn, p) {
    // userId なら 1 対 1、userIds なら複数人。同じ顔ぶれの DM は 1 つにまとめる
    const others = [...new Set(Array.isArray(p.userIds) ? p.userIds : [p.userId])];
    if (!others.length || others.some((id) => typeof id !== 'string' || !Object.hasOwn(this.db.users, id) || id === conn.userId)) fail('相手が見つかりません');
    if (others.length + 1 > DM_MAX) fail(`DM は自分を含めて${DM_MAX}人までです`);
    const members = [conn.userId, ...others].sort();
    const id = `dm_${members.join('_')}`;
    if (!this.db.channels[id]) {
      this.db.channels[id] = { id, type: 'dm', name: '', topic: '', members, createdAt: Date.now() };
      this.store.save();
      this.toChannel(id, { t: 'channel', channel: this.db.channels[id] });
    }
    return this.db.channels[id];
  },

  // ---- メッセージ ----
  history(conn, p) {
    this.need(conn, p.channelId);
    const before = Number(p.before) || Infinity;
    const roots = this.list(p.channelId).filter((m) => !m.parentId && m.ts < before);
    return { messages: roots.slice(-PAGE).map((m) => this.view(m)), hasMore: roots.length > PAGE };
  },

  thread(conn, p) {
    this.need(conn, p.channelId);
    return this.replies(p.channelId, p.rootId).map((m) => this.view(m));
  },

  send(conn, p) {
    this.need(conn, p.channelId);
    const text = str(p.text, 8000) || fail('メッセージが空です');
    if (p.parentId && !this.findRoot(p.channelId, p.parentId)) fail('スレッドが見つかりません');
    this.postMessage(conn.userId, p.channelId, { text, parentId: p.parentId || null });
  },

  edit(conn, p) {
    const m = this.ownMessage(conn, p);
    m.text = str(p.text, 8000) || fail('メッセージが空です');
    m.mentions = this.findMentions(m.text, m.mentions);
    m.editedAt = Date.now();
    this.store.save();
    this.updated(m);
  },

  delete(conn, p) {
    const m = this.ownMessage(conn, p);
    for (const id of m.fileIds || []) {
      delete this.db.files[id];
      fs.rm(path.join(this.store.uploadDir, id), { force: true }, () => {});
    }
    Object.assign(m, { deleted: true, text: '', fileIds: [], docId: null, roulette: null, reactions: {}, mentions: [] });
    this.store.save();
    this.updated(m);
    const root = m.parentId && this.list(m.channelId).find((x) => x.id === m.parentId);
    if (root) this.updated(root);
  },

  react(conn, p) {
    this.need(conn, p.channelId);
    const m = this.list(p.channelId).find((x) => x.id === p.id && !x.deleted) || fail('メッセージが見つかりません');
    const emoji = str(p.emoji, 16);
    if (!/\p{Extended_Pictographic}/u.test(emoji)) fail('絵文字を指定してください');
    const users = m.reactions[emoji] || [];
    const next = users.includes(conn.userId) ? users.filter((u) => u !== conn.userId) : [...users, conn.userId];
    if (next.length) m.reactions[emoji] = next;
    else delete m.reactions[emoji];
    this.store.save();
    this.updated(m);
  },

  read(conn, p) {
    this.need(conn, p.channelId);
    (this.db.reads[conn.userId] ??= {})[p.channelId] = this.store.now();
    this.store.save();
    // 同じ人が開いている別タブの未読も消す
    for (const c of this.conns) if (c !== conn && c.userId === conn.userId) c.send({ t: 'read', channelId: p.channelId });
  },

  typing(conn, p) {
    this.need(conn, p.channelId);
    this.toChannel(p.channelId, { t: 'typing', channelId: p.channelId, parentId: p.parentId || null, userId: conn.userId }, conn);
  },

  // ---- 遊び ----
  cheer(conn, p) {
    this.need(conn, p.channelId);
    if (!CHEERS.includes(p.emoji)) fail('使えない絵文字です');
    if (this.allow(conn, 15)) this.toChannel(p.channelId, { t: 'cheer', channelId: p.channelId, userId: conn.userId, emoji: p.emoji });
  },

  roulette(conn, p) {
    this.need(conn, p.channelId);
    if (p.parentId && !this.findRoot(p.channelId, p.parentId)) fail('スレッドが見つかりません');
    let options;
    if (Array.isArray(p.options)) {
      options = [...new Set(p.options.map((o) => str(o, 24)).filter(Boolean))].map((label) => ({ label }));
    } else {
      // メンバー指定がなければ、いま参加している人から選ぶ
      const ids = Array.isArray(p.members) ? p.members : Object.keys(this.db.users).filter((id) => this.presence(id) !== 'offline');
      options = [...new Set(ids)]
        .filter((id) => Object.hasOwn(this.db.users, id) && this.canAccess(id, p.channelId))
        .map((id) => ({ label: this.db.users[id].name, userId: id }));
    }
    if (options.length < 2) fail('候補が 2 つ以上必要です');
    if (options.length > 12) fail('候補は 12 個までです');
    // 結果はサーバーで決め、全員に同じものを配る
    const roulette = { title: str(p.title, 60) || 'ルーレット', options, winner: randomInt(options.length) };
    this.postMessage(conn.userId, p.channelId, { roulette, parentId: p.parentId || null });
  },

  'plaza:move'(conn, p) {
    const [x, y] = [Number(p.x), Number(p.y)];
    if (!Number.isFinite(x) || !Number.isFinite(y)) fail('移動先が正しくありません');
    if (this.allow(conn, 20)) this.moveTo(conn.userId, { x: Math.min(Math.max(x, 3), 97), y: Math.min(Math.max(y, 6), 95) }, conn);
  },

  'plaza:say'(conn, p) {
    const text = str(p.text, 40) || fail('ひとことを入力してください');
    if (this.allow(conn, 5)) this.toAll({ t: 'plaza:say', userId: conn.userId, text });
  },

  'plaza:five'(conn, p) {
    if (!Object.hasOwn(this.db.users, p.userId) || p.userId === conn.userId) fail('相手が見つかりません');
    if (this.allow(conn, 5)) this.toAll({ t: 'plaza:five', from: conn.userId, to: p.userId });
  },

  // ---- ファイル ----
  'file:view'(conn, p) {
    this.stopViewing(conn);
    const file = p.fileId && Object.hasOwn(this.db.files, p.fileId) ? this.db.files[p.fileId] : null;
    if (!file) return;
    this.need(conn, file.channelId);
    if (!this.viewers.has(file.id)) this.viewers.set(file.id, new Set());
    this.viewers.get(file.id).add(conn);
    this.broadcastViewers(file.id);
  },

  'channel:files'(conn, p) {
    this.need(conn, p.channelId);
    return this.list(p.channelId)
      .flatMap((m) => (m.fileIds || []).map((id) => ({ ...this.db.files[id], ts: m.ts })))
      .reverse();
  },

  // ---- ドキュメント ----
  'doc:create'(conn, p) {
    this.need(conn, p.channelId);
    if (p.parentId && !this.findRoot(p.channelId, p.parentId)) fail('スレッドが見つかりません');
    const id = randomUUID();
    this.db.docs[id] = {
      id,
      title: str(p.title, 80) || '無題のドキュメント',
      channelId: p.channelId,
      createdBy: conn.userId,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    this.broadcastDoc(id);
    this.postMessage(conn.userId, p.channelId, { docId: id, parentId: p.parentId || null });
    return this.docs.meta(id);
  },

  'doc:rename'(conn, p) {
    this.needDoc(conn, p.docId).title = str(p.title, 80) || '無題のドキュメント';
    this.store.save();
    this.broadcastDoc(p.docId);
  },

  'doc:open'(conn, p) {
    this.needDoc(conn, p.docId);
    return this.docs.open(conn, p.docId, p.sv);
  },

  'doc:update'(conn, p) {
    this.needDoc(conn, p.docId);
    this.docs.update(conn, p.docId, p.update);
  },

  'doc:awareness'(conn, p) {
    this.needDoc(conn, p.docId);
    this.docs.awareness(conn, p.docId, p.update);
  },

  'doc:close'(conn, p) {
    this.docs.close(conn, p.docId);
  },
};
