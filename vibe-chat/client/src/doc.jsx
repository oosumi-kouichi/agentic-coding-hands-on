// インライン共同編集ドキュメント（Yjs + CodeMirror）
import { useEffect, useRef, useState } from 'preact/hooks';
import * as Y from 'yjs';
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate, removeAwarenessStates } from 'y-protocols/awareness';
import { yCollab, yUndoManagerKeymap } from 'y-codemirror.next';
import { EditorView, basicSetup } from 'codemirror';
import { keymap, placeholder } from '@codemirror/view';
import { EditorState } from '@codemirror/state';
import { markdown } from '@codemirror/lang-markdown';
import { S, set, call, me, onDocEvent, setFlow, toast } from './store.js';
import { Icon } from './icons.jsx';
import { emit, request } from './net.js';
import { Avatars, Markdown, isIme } from './ui.jsx';

const toB64 = (u8) => {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(s);
};
const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** サーバーと差分を交換し、切断中の編集も再接続時に統合する */
class DocSession {
  constructor(docId) {
    this.docId = docId;
    this.ydoc = new Y.Doc();
    this.text = this.ydoc.getText('content');
    this.awareness = new Awareness(this.ydoc);
    this.setUser();
    this.ydoc.on('update', (u, origin) => origin !== this && emit('doc:update', { docId, update: toB64(u) }));
    this.awareness.on('update', ({ added, updated, removed }, origin) => {
      if (origin !== this) emit('doc:awareness', { docId, update: toB64(encodeAwarenessUpdate(this.awareness, [...added, ...updated, ...removed])) });
    });
    this.off = onDocEvent((msg) => {
      if (msg.docId !== docId) return;
      if (msg.t === 'doc:update') Y.applyUpdate(this.ydoc, fromB64(msg.update), this);
      else applyAwarenessUpdate(this.awareness, fromB64(msg.update), this);
    });
  }

  setUser() {
    const { name, color } = me();
    this.awareness.setLocalStateField('user', { name, color, colorLight: `${color}44` });
  }

  async sync() {
    const { docId, ydoc } = this;
    const res = await request('doc:open', { docId, sv: toB64(Y.encodeStateVector(ydoc)) });
    if (this.closed) return emit('doc:close', { docId });
    Y.applyUpdate(ydoc, fromB64(res.update), this);
    emit('doc:update', { docId, update: toB64(Y.encodeStateAsUpdate(ydoc, fromB64(res.sv))) });
    // 切断中にいなくなった人のカーソルを消してから最新の参加者を反映する
    removeAwarenessStates(this.awareness, [...this.awareness.getStates().keys()].filter((id) => id !== ydoc.clientID), this);
    if (res.awareness) applyAwarenessUpdate(this.awareness, fromB64(res.awareness), this);
    this.setUser();
  }

  close() {
    this.closed = true;
    this.off();
    emit('doc:close', { docId: this.docId });
    this.awareness.destroy();
    this.ydoc.destroy();
  }
}

export function DocPanel({ id }) {
  const doc = S.docs[id];
  const host = useRef();
  const session = useRef();
  const [text, setText] = useState('');
  const [ready, setReady] = useState(false);
  const [mode, setMode] = useState('split');
  const [title, setTitle] = useState(null); // null = 編集中でない

  useEffect(() => {
    const s = (session.current = new DocSession(id));
    const undoManager = new Y.UndoManager(s.text);
    const view = new EditorView({
      parent: host.current,
      state: EditorState.create({
        extensions: [
          keymap.of(yUndoManagerKeymap),
          basicSetup,
          markdown(),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ 'aria-label': 'ドキュメント本文' }),
          placeholder('# 見出し\n\nMarkdown で書き始めましょう。変更は全員にリアルタイムで反映されます。'),
          yCollab(s.text, s.awareness, { undoManager }),
        ],
      }),
    });
    let timer;
    const update = () => {
      timer ??= setTimeout(() => {
        timer = null;
        setText(s.text.toString());
      }, 80);
    };
    s.text.observe(update);
    return () => {
      clearTimeout(timer);
      session.current = null;
      view.destroy();
      undoManager.destroy();
      s.close();
    };
  }, [id]);

  // 開いている間に改名したら、ほかの人に見えるカーソルの名前も変える
  useEffect(() => session.current.setUser(), [me().name]);

  // 初回と再接続のたびに同期する
  useEffect(() => {
    let live = true;
    session.current.sync().then(
      () => live && setReady(true),
      (e) => live && S.connected && toast({ title: 'ドキュメントを開けませんでした', text: e.message, error: true }),
    );
    return () => (live = false);
  }, [id, S.epoch]);

  if (!doc) return null;
  const rename = () => {
    if (title !== null && title.trim() && title !== doc.title) call('doc:rename', { docId: id, title });
    setTitle(null);
  };
  const download = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([session.current.text.toString()], { type: 'text/markdown' }));
    a.download = `${doc.title.replace(/[\\/:*?"<>|]/g, '_')}.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const flowing = me().flow?.docId === id;
  return (
    <section class="panel doc-panel">
      <header class="bar">
        <span class="bar-icon"><Icon name="doc" /></span>
        <input
          class="doc-title"
          aria-label="ドキュメントのタイトル"
          value={title ?? doc.title}
          onFocus={(e) => setTitle(e.target.value)}
          onInput={(e) => setTitle(e.target.value)}
          onBlur={rename}
          onKeyDown={(e) => e.key === 'Enter' && !isIme(e) && e.target.blur()}
        />
        <Avatars ids={doc.editors} size={26} />
        <button class="icon" onClick={() => set({ panel: null })} aria-label="ドキュメントを閉じる"><Icon name="close" /></button>
      </header>
      <div class="doc-bar">
        <div class="seg" role="group" aria-label="表示モード">
          {[['edit', '編集'], ['split', '分割'], ['preview', 'プレビュー']].map(([k, label]) => (
            <button key={k} class={mode === k ? 'on' : ''} aria-pressed={mode === k} onClick={() => setMode(k)}>{label}</button>
          ))}
        </div>
        <span class={`sync${S.connected && ready ? ' ok' : ''}`}>{S.connected ? (ready ? '同期済み' : '読み込み中…') : 'オフライン（再接続時に同期）'}</span>
        <span class="grow" />
        {!flowing && (
          <button class="tool" title="今この資料を書いていることをチームに共有" onClick={() => setFlow({ mode: 'writing', topic: doc.title, docId: id, channelId: doc.channelId })}>
            <Icon name="live" size={16} /> 作成中をフローで共有
          </button>
        )}
        <button class="tool" onClick={download}><Icon name="download" size={16} /> .md</button>
      </div>
      <div class={`doc-body ${mode}`}>
        <div class="doc-edit" ref={host} />
        <div class="doc-preview">{text ? <Markdown text={text} /> : <p class="muted">プレビューがここに表示されます</p>}</div>
      </div>
    </section>
  );
}
