// WebSocket クライアント: 応答待ちリクエストと自動再接続
let ws = null;
let seq = 0;
let retry = 0;
let handlers = {};
const pending = new Map();

export function connect(h) {
  handlers = h;
  open();
  setInterval(() => {
    // 応答がなければ「つながっているように見えて切れている」状態なので張り直す
    const target = ws;
    if (target?.readyState === WebSocket.OPEN) request('ping').catch(() => target.close());
  }, 20000);
}

function open() {
  const sock = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  ws = sock;
  sock.onopen = () => {
    retry = 0;
    handlers.onOpen();
  };
  sock.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    if (msg.t !== 'ack') return handlers.onEvent(msg);
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    clearTimeout(p.timer);
    if (msg.ok) p.resolve(msg.data);
    else p.reject(new Error(msg.error));
  };
  sock.onclose = () => {
    for (const p of pending.values()) {
      clearTimeout(p.timer);
      p.reject(new Error('接続が切れました'));
    }
    pending.clear();
    handlers.onClose();
    setTimeout(open, Math.min(500 * 2 ** retry++, 8000));
  };
}

export function request(t, p) {
  return new Promise((resolve, reject) => {
    if (ws?.readyState !== WebSocket.OPEN) return reject(new Error('サーバーに接続していません'));
    const id = ++seq;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error('サーバーから応答がありません'));
    }, 10000);
    pending.set(id, { resolve, reject, timer });
    ws.send(JSON.stringify({ t, id, p }));
  });
}

/** 応答を待たない送信（入力中表示や共同編集の差分など） */
export function emit(t, p) {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ t, p }));
}
