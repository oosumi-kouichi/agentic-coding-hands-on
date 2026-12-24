// 共同編集ドキュメント: Yjs(CRDT) の状態をサーバーで保持し、更新を参加者へ中継する
import * as Y from 'yjs';
import * as awarenessProtocol from 'y-protocols/awareness';

const b64 = (u8) => Buffer.from(u8).toString('base64');
const unb64 = (s) => new Uint8Array(Buffer.from(s, 'base64'));

export class DocRooms {
  /** onChange(docId): 本文または参加者が変わったとき（間引いて）呼ばれる */
  constructor(store, onChange) {
    this.store = store;
    this.onChange = onChange;
    this.rooms = new Map();
    this.dirty = new Set();
  }

  room(docId) {
    let room = this.rooms.get(docId);
    if (room) return room;
    const ydoc = new Y.Doc();
    const saved = this.store.db.docStates[docId];
    if (saved) Y.applyUpdate(ydoc, unb64(saved));
    const awareness = new awarenessProtocol.Awareness(ydoc);
    awareness.setLocalState(null);
    room = { ydoc, awareness, conns: new Map(), timer: null };
    this.rooms.set(docId, room);

    const relay = (msg, origin) => {
      for (const conn of room.conns.keys()) if (conn !== origin) conn.send(msg);
    };
    ydoc.on('update', (update, origin) => {
      this.dirty.add(docId);
      this.store.db.docs[docId].updatedAt = Date.now();
      this.store.save();
      relay({ t: 'doc:update', docId, update: b64(update) }, origin);
      this.changed(docId);
    });
    awareness.on('update', ({ added, updated, removed }, origin) => {
      const ids = room.conns.get(origin);
      if (ids) {
        for (const id of added) ids.add(id);
        for (const id of removed) ids.delete(id);
      }
      const update = awarenessProtocol.encodeAwarenessUpdate(awareness, [...added, ...updated, ...removed]);
      relay({ t: 'doc:awareness', docId, update: b64(update) }, origin);
    });
    return room;
  }

  changed(docId) {
    const room = this.rooms.get(docId);
    if (!room || room.timer) return;
    room.timer = setTimeout(() => {
      room.timer = null;
      this.onChange(docId);
      this.release(docId);
    }, 300);
  }

  /** 誰も開いていないドキュメントはメモリから外す */
  release(docId) {
    const room = this.rooms.get(docId);
    if (!room || room.conns.size || room.timer) return;
    this.persist(docId);
    room.awareness.destroy();
    room.ydoc.destroy();
    this.rooms.delete(docId);
  }

  open(conn, docId, stateVector) {
    const room = this.room(docId);
    if (!room.conns.has(conn)) room.conns.set(conn, new Set());
    this.changed(docId);
    const active = [...room.awareness.getStates().keys()];
    return {
      update: b64(Y.encodeStateAsUpdate(room.ydoc, stateVector ? unb64(stateVector) : undefined)),
      sv: b64(Y.encodeStateVector(room.ydoc)),
      awareness: active.length ? b64(awarenessProtocol.encodeAwarenessUpdate(room.awareness, active)) : null,
    };
  }

  update(conn, docId, update) {
    const room = this.rooms.get(docId);
    if (room?.conns.has(conn)) Y.applyUpdate(room.ydoc, unb64(update), conn);
  }

  awareness(conn, docId, update) {
    const room = this.rooms.get(docId);
    if (room?.conns.has(conn)) awarenessProtocol.applyAwarenessUpdate(room.awareness, unb64(update), conn);
  }

  close(conn, docId) {
    const room = this.rooms.get(docId);
    const ids = room?.conns.get(conn);
    if (!ids) return;
    room.conns.delete(conn);
    awarenessProtocol.removeAwarenessStates(room.awareness, [...ids], null);
    this.changed(docId);
  }

  closeAll(conn) {
    for (const docId of [...this.rooms.keys()]) this.close(conn, docId);
  }

  persist(docId) {
    if (!this.dirty.delete(docId)) return;
    this.store.db.docStates[docId] = b64(Y.encodeStateAsUpdate(this.rooms.get(docId).ydoc));
    this.store.save();
  }

  persistAll() {
    for (const docId of [...this.dirty]) {
      this.dirty.delete(docId);
      const room = this.rooms.get(docId);
      if (room) this.store.db.docStates[docId] = b64(Y.encodeStateAsUpdate(room.ydoc));
    }
  }

  /** チャット上のカードに出す抜粋と編集中メンバー */
  meta(docId) {
    let room = this.rooms.get(docId);
    let text;
    if (room) {
      text = room.ydoc.getText('content').toString();
    } else {
      const ydoc = new Y.Doc();
      const saved = this.store.db.docStates[docId];
      if (saved) Y.applyUpdate(ydoc, unb64(saved));
      text = ydoc.getText('content').toString();
      ydoc.destroy();
    }
    const editors = room ? [...new Set([...room.conns.keys()].map((c) => c.userId))] : [];
    return { ...this.store.db.docs[docId], snippet: text.slice(0, 240), length: text.length, editors };
  }
}
