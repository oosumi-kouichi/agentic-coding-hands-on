// アプリ全体の状態と操作
import { useEffect, useReducer } from 'preact/hooks';
import { connect, request, emit } from './net.js';
import { flowLabel } from '../../shared/flow.js';

export const S = {
  phase: 'loading', // loading | login | ready
  connected: false,
  epoch: 0, // 再接続のたびに増える（ドキュメントの再同期に使う）
  me: null,
  users: {},
  channels: {},
  docs: {},
  unread: {},
  flowLog: [],
  messages: {}, // channelId -> { list, hasMore }
  threads: {}, // rootId -> 返信一覧
  expanded: {}, // 一覧の中で開いているスレッド rootId -> channelId
  uploads: {},
  typing: {},
  viewers: {},
  spots: {}, // userId -> 広場での { x, y, ms }
  says: {}, // userId -> 広場の吹き出し
  spins: {}, // 届いたばかりのルーレット -> 回り始めた時刻
  boardTab: 'plaza', // plaza | list
  view: 'chat', // chat | flow
  current: 'general',
  panel: null, // { type: 'thread' | 'doc' | 'shelf', id }
  modal: null, // { type, ... }
  sidebar: false,
  toasts: [],
  missed: [], // 通知オフ中に届いたもの
};

const listeners = new Set();
let queued = false;
export function render() {
  if (queued) return;
  queued = true;
  queueMicrotask(() => {
    queued = false;
    for (const l of listeners) l();
  });
}
export function useStore() {
  const [, force] = useReducer((n) => n + 1, 0);
  useEffect(() => {
    listeners.add(force);
    return () => listeners.delete(force);
  }, []);
}
export const set = (patch) => {
  Object.assign(S, patch);
  render();
};

// ---- 保存（タブごとの現在ユーザーは session、過去に使ったユーザーは local） ----
const load = (storage, key, fallback) => {
  try {
    return JSON.parse(storage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
};
export const knownUsers = () => load(localStorage, 'vibe:known', []);
const saveKnown = (list) => localStorage.setItem('vibe:known', JSON.stringify(list.slice(0, 8)));

// ---- 参照 ----
export const me = () => S.users[S.me];
export const muted = () => !!me()?.flow?.mute;
export const isGroupDm = (ch) => ch.type === 'dm' && ch.members.length > 2;
export const channelInfo = (ch) => {
  if (ch.type !== 'dm') return { name: ch.name, icon: ch.type === 'private' ? '🔒' : '#' };
  const peers = ch.members.filter((id) => id !== S.me).map((id) => S.users[id]).filter(Boolean);
  // peer は 1 対 1 の相手。グループ DM では peers だけが入る
  return { name: peers.map((u) => u.name).join('、') || '不明', peers, peer: isGroupDm(ch) ? undefined : peers[0] };
};

// ---- トースト・通知 ----
export function toast(t) {
  const item = { id: Math.random(), ...t };
  set({ toasts: [...S.toasts.slice(-3), item] });
  setTimeout(() => dismiss(item.id), t.duration || 5000);
}
export const dismiss = (id) => set({ toasts: S.toasts.filter((t) => t.id !== id) });
/** 失敗したらトーストで知らせる request。失敗時は undefined を返す */
export async function call(t, p) {
  try {
    return (await request(t, p)) ?? null;
  } catch (e) {
    toast({ title: '操作できませんでした', text: e.message, error: true });
    return undefined;
  }
}

const summary = (m) => m.text || (m.roulette && `ルーレット: ${m.roulette.title}`) || (m.docId ? `${S.docs[m.docId]?.title || 'ドキュメント'}` : m.files.map((f) => f.name).join('、'));

function notify(m) {
  const user = S.users[m.userId];
  const ch = S.channels[m.channelId];
  if (!user || !ch) return;
  const open = () => {
    openChannel(ch.id);
    if (m.parentId) openThread(m.parentId);
  };
  const item = { title: ch.type !== 'dm' ? `${user.name}（${channelInfo(ch).name}）` : isGroupDm(ch) ? `${user.name}（グループ DM）` : user.name, text: summary(m).slice(0, 120), user, open };
  if (muted()) return set({ missed: [...S.missed, { ...item, ts: m.ts }].slice(-50) });
  toast(item);
  if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
    const n = new Notification(item.title, { body: item.text, tag: m.id });
    n.onclick = () => {
      window.focus();
      open();
      n.close();
    };
  }
}

/** 通知オフが終わっていれば、その間に届いたものをまとめて見せる */
function showMissed() {
  if (muted() || !S.missed.length) return false;
  S.modal = { type: 'missed', items: S.missed };
  S.missed = [];
  return true;
}

// ---- ログイン ----
let token = sessionStorage.getItem('vibe:token');

const rememberMe = ({ name, avatar, color }) => saveKnown([{ token, name, avatar, color }, ...knownUsers().filter((k) => k.token !== token)]);

function onLogin(data) {
  token = data.token;
  sessionStorage.setItem('vibe:token', token);
  const users = Object.fromEntries(data.users.map((u) => [u.id, u]));
  const mine = users[data.me];
  rememberMe(mine);
  const channels = Object.fromEntries(data.channels.map((c) => [c.id, c]));
  const wanted = S.phase === 'ready' ? S.current : sessionStorage.getItem('vibe:channel');
  Object.assign(S, {
    phase: 'ready',
    epoch: S.epoch + 1,
    me: data.me,
    users,
    channels,
    docs: Object.fromEntries(data.docs.map((d) => [d.id, d])),
    unread: data.unread,
    flowLog: data.flowLog,
    spots: data.spots,
    messages: {},
    threads: {},
    expanded: Object.fromEntries(Object.entries(S.expanded).filter(([, cid]) => channels[cid])),
    uploads: {},
    viewers: {},
    current: channels[wanted] ? wanted : 'general',
  });
  showMissed(); // 切断中に集中モードの期限が来ていた場合
  const open = { ...S.expanded, ...(S.panel?.type === 'thread' && { [S.panel.id]: S.panel.channelId }) };
  for (const [rootId, cid] of Object.entries(open)) loadThread(rootId, cid);
  loadHistory(S.current);
  emit('active', { active: !idle });
  render();
}

export async function join(name, avatar) {
  onLogin(await request('join', { name, avatar }));
}
export async function resume(t) {
  try {
    onLogin(await request('auth', { token: t }));
  } catch (e) {
    if (e.message.includes('ログイン情報')) saveKnown(knownUsers().filter((k) => k.token !== t));
    throw e;
  }
}
export function logout() {
  sessionStorage.removeItem('vibe:token');
  sessionStorage.removeItem('vibe:channel');
  location.reload();
}

export function start() {
  connect({
    async onOpen() {
      S.connected = true;
      if (!token) return set({ phase: 'login' });
      try {
        await resume(token);
      } catch (e) {
        if (!e.message.includes('ログイン情報')) return; // 切断なら再接続で復帰する
        token = null;
        sessionStorage.removeItem('vibe:token');
        set({ phase: 'login' });
      }
    },
    onClose: () => set({ connected: false }),
    onEvent,
  });
}

// ---- 受信イベント ----
const upsert = (list, m) => {
  const i = list.findIndex((x) => x.id === m.id);
  if (i < 0) return [...list, m];
  return list.map((x) => (x.id === m.id ? m : x));
};
const isReading = (cid) => S.view === 'chat' && S.current === cid && document.visibilityState === 'visible' && document.hasFocus();

function applyMessage(m, isNew) {
  if (m.parentId) {
    const list = S.threads[m.parentId];
    if (list && (isNew || list.some((x) => x.id === m.id))) S.threads[m.parentId] = upsert(list, m);
    return;
  }
  const box = S.messages[m.channelId];
  if (box && (isNew || box.list.some((x) => x.id === m.id))) box.list = upsert(box.list, m);
}

const events = {
  user({ user }) {
    const before = S.users[user.id];
    S.users[user.id] = user;
    if (user.id !== S.me) return;
    if (before?.name !== user.name) rememberMe(user);
    if (before?.flow?.mute && !user.flow?.mute && !showMissed()) toast({ title: '通知オンに戻りました', text: '通知オフ中に届いた通知はありません' });
  },
  'flow:log'({ entry }) {
    S.flowLog = [entry, ...S.flowLog].slice(0, 50);
  },
  channel({ channel }) {
    S.channels[channel.id] = channel;
  },
  'channel:gone'({ channelId }) {
    delete S.channels[channelId];
    delete S.messages[channelId];
    delete S.unread[channelId];
    for (const [id, cid] of Object.entries(S.expanded)) if (cid === channelId) delete S.expanded[id];
    if (S.current === channelId) openChannel('general');
  },
  message({ message: m, notify: shouldNotify, mention }) {
    if (m.roulette) S.spins[m.id] = Date.now();
    applyMessage(m, true);
    delete S.typing[`${m.channelId}:${m.parentId || ''}:${m.userId}`];
    if (!shouldNotify) return;
    const threadOpen = S.expanded[m.parentId] || (S.panel?.type === 'thread' && S.panel.id === m.parentId);
    if (isReading(m.channelId) && (!m.parentId || threadOpen)) return markRead(m.channelId);
    const u = S.unread[m.channelId] || { count: 0, mention: 0 };
    S.unread[m.channelId] = { count: u.count + 1, mention: u.mention + (mention ? 1 : 0) };
    if (mention || m.parentId) notify(m);
  },
  'message:update'({ message }) {
    applyMessage(message, false);
  },
  read({ channelId }) {
    delete S.unread[channelId];
  },
  typing({ channelId, parentId, userId }) {
    const key = `${channelId}:${parentId || ''}:${userId}`;
    clearTimeout(S.typing[key]?.timer);
    const timer = setTimeout(() => {
      delete S.typing[key];
      render();
    }, 3500);
    S.typing[key] = { channelId, parentId, userId, timer };
  },
  upload({ upload }) {
    if (upload.state === 'progress') S.uploads[upload.id] = upload;
    else delete S.uploads[upload.id];
  },
  'file:viewers'({ fileId, users }) {
    S.viewers[fileId] = users;
  },
  'doc:meta'({ doc }) {
    S.docs[doc.id] = doc;
  },
};
/** 状態に残らない一瞬の演出（盛り上げ・ハイタッチ）の受け口 */
const fxListeners = new Set();
export const onFx = (fn) => {
  fxListeners.add(fn);
  return () => fxListeners.delete(fn);
};
Object.assign(events, {
  spot({ userId, x, y }) {
    walk(userId, x, y);
  },
  'plaza:say'({ userId, text }) {
    clearTimeout(S.says[userId]?.timer);
    const timer = setTimeout(() => {
      delete S.says[userId];
      render();
    }, 6000);
    S.says[userId] = { text, timer };
  },
  'plaza:five'(msg) {
    for (const l of fxListeners) l(msg);
    const onPlaza = S.view === 'flow' && S.boardTab === 'plaza';
    if (msg.to === S.me && !onPlaza && !muted()) {
      const user = S.users[msg.from];
      toast({ user, title: `${user?.name} さんがハイタッチ！`, text: 'クリックして広場へ', open: () => set({ view: 'flow', boardTab: 'plaza', panel: null }) });
    }
  },
  cheer(msg) {
    for (const l of fxListeners) l(msg);
  },
});

function walk(userId, x, y) {
  const from = S.spots[userId] || { x, y };
  // 横長の広場なので縦の移動は短めに数え、距離に応じた時間で歩かせる
  const ms = Math.min(Math.max(Math.hypot(x - from.x, (y - from.y) * 0.6) * 38, 160), 2600);
  S.spots[userId] = { x, y, ms };
}
export function moveMe(x, y) {
  const to = { x: Math.min(Math.max(x, 3), 97), y: Math.min(Math.max(y, 6), 95) };
  walk(S.me, to.x, to.y);
  emit('plaza:move', to);
  render();
}

const docListeners = new Set();
export const onDocEvent = (fn) => {
  docListeners.add(fn);
  return () => docListeners.delete(fn);
};

function onEvent(msg) {
  if (msg.t === 'doc:update' || msg.t === 'doc:awareness') {
    for (const l of docListeners) l(msg);
    return;
  }
  events[msg.t]?.(msg);
  render();
}

// ---- 操作 ----
export function markRead(cid) {
  delete S.unread[cid];
  emit('read', { channelId: cid });
  render();
}

async function loadHistory(cid) {
  const data = await call('history', { channelId: cid });
  if (!data) return;
  S.messages[cid] = { list: data.messages, hasMore: data.hasMore };
  if (isReading(cid)) markRead(cid);
  render();
}
export async function loadOlder(cid) {
  const box = S.messages[cid];
  if (!box?.hasMore || box.loading) return;
  box.loading = true;
  const data = await call('history', { channelId: cid, before: box.list[0]?.ts });
  box.loading = false;
  if (!data) return;
  box.list = [...data.messages, ...box.list];
  box.hasMore = data.hasMore;
  render();
}
async function loadThread(rootId, channelId) {
  const data = await call('thread', { channelId, rootId });
  if (data) S.threads[rootId] = data;
  render();
}

export function openChannel(cid) {
  if (!S.channels[cid]) return;
  const changed = S.current !== cid;
  sessionStorage.setItem('vibe:channel', cid);
  // ドキュメントは「別チャンネルを見ながら編集」できるよう開いたままにする
  set({ current: cid, view: 'chat', sidebar: false, panel: changed && S.panel?.type !== 'doc' ? null : S.panel });
  if (S.messages[cid]) markRead(cid);
  else loadHistory(cid);
}
export async function openDm(...userIds) {
  const ch = await call('dm', { userIds });
  if (!ch) return false;
  S.channels[ch.id] = ch;
  openChannel(ch.id);
  return true;
}
export function openThread(rootId) {
  set({ panel: { type: 'thread', id: rootId, channelId: S.current } });
  loadThread(rootId, S.current);
  if (S.unread[S.current]) markRead(S.current);
}
/** 一覧の中でスレッドを開閉する */
export async function toggleThread(rootId, channelId) {
  if (S.expanded[rootId]) {
    delete S.expanded[rootId];
    return render();
  }
  await loadThread(rootId, channelId); // 読み込んでから開き、高さが二段階で変わらないようにする
  if (!S.threads[rootId]) return;
  S.expanded[rootId] = channelId;
  if (S.unread[channelId]) markRead(channelId);
  render();
}
export const openDoc = (id) => set({ panel: { type: 'doc', id }, sidebar: false, modal: null });
export async function createDoc(title, channelId, parentId) {
  const doc = await call('doc:create', { title, channelId, parentId });
  if (!doc) return false;
  S.docs[doc.id] = doc;
  openDoc(doc.id);
  return true;
}

export function uploadFiles(files, channelId, parentId) {
  for (const file of files) {
    const fail = (text) => toast({ title: `${file.name} を共有できませんでした`, text, error: true });
    if (file.size > 50 * 1024 * 1024) {
      fail('ファイルは 50MB までです');
      continue;
    }
    const q = new URLSearchParams({ channel: channelId, name: file.name, ...(parentId && { parent: parentId }) });
    fetch(`/api/upload?${q}`, { method: 'POST', headers: { 'x-token': token }, body: file })
      .then(async (res) => {
        if (!res.ok) fail((await res.json().catch(() => ({}))).error || `エラー ${res.status}`);
      })
      .catch(() => fail('フォルダは共有できません。ファイルの場合は通信状況を確認してください'));
  }
}

export async function setFlow(p) {
  const ok = await call('flow', p);
  if (ok !== undefined && p.mode) toast({ title: 'フローを共有しました', text: me()?.flow ? flowLabel(me().flow) : '', duration: 2500 });
  return ok !== undefined;
}

// ---- 離席検知・既読・タイトル ----
let idle = false;
let idleTimer;
const wake = () => {
  if (idle) {
    idle = false;
    emit('active', { active: true });
  }
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    idle = true;
    emit('active', { active: false });
  }, 5 * 60 * 1000);
};
for (const ev of ['pointermove', 'pointerdown', 'keydown', 'focus']) window.addEventListener(ev, wake, { passive: true });
wake();
window.addEventListener('focus', () => {
  if (S.phase === 'ready' && S.view === 'chat' && S.unread[S.current]) markRead(S.current);
});
listeners.add(() => {
  const n = muted() ? 0 : Object.values(S.unread).reduce((a, u) => a + u.mention, 0);
  document.title = n ? `(${n}) Vibe Chat` : 'Vibe Chat';
});
