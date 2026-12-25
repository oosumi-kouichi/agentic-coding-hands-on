// 小さな共通部品とユーティリティ
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { S, set } from './store.js';
import { Icon } from './icons.jsx';
import { FLOW_MODES, flowLabel } from '../../shared/flow.js';
import { NAME_MAX, cleanName, countChars, mentionPattern } from '../../shared/name.js';

marked.setOptions({ gfm: true, breaks: true });
DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A') {
    node.setAttribute('target', '_blank');
    node.setAttribute('rel', 'noopener noreferrer');
  }
});
// class / id / style を許すとチャット本文からアプリの見た目を偽装できてしまう
const PURIFY = { FORBID_ATTR: ['style', 'class', 'id'], FORBID_TAGS: ['style', 'form', 'button', 'textarea', 'select'] };

/** mentions: [本文に書かれている名前, userId] の組。改名していれば今の名前で表示する */
export function Markdown({ text, mentions = [] }) {
  const ref = useRef();
  const html = useMemo(() => DOMPurify.sanitize(marked.parse(text), PURIFY), [text]);
  const people = new Map(mentions.filter(([, id]) => S.users[id]).map(([name, id]) => [name, S.users[id]]));
  const key = JSON.stringify([...people].map(([name, u]) => [name, u.id, u.name]));
  useEffect(() => {
    const root = ref.current;
    root.innerHTML = html;
    if (!people.size) return;
    const re = mentionPattern(people.keys());
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) if (!walker.currentNode.parentElement.closest('code, a')) nodes.push(walker.currentNode);
    for (const node of nodes) {
      const parts = node.data.split(re);
      if (parts.length < 2) continue;
      node.replaceWith(
        ...parts.map((p, i) => {
          if (i % 2 === 0) return p;
          const el = document.createElement('span');
          const user = people.get(p);
          el.className = `mention${user.id === S.me ? ' me' : ''}`;
          el.textContent = `@${user.name}`;
          return el;
        }),
      );
    }
  }, [html, key]);
  return <div class="md" ref={ref} />;
}

export function Avatar({ user, size = 36, dot }) {
  if (!user) return null;
  return (
    <span class="avatar" style={{ '--c': user.color, '--s': `${size}px` }}>
      {user.avatar}
      {dot && <i class={`dot ${user.presence}${user.flow?.mute ? ' mute' : ''}`} title={PRESENCE[user.presence]} />}
    </span>
  );
}

/** 表示名の入力欄。maxLength は絵文字を複数文字と数えるので使わず、サーバーと同じ数え方で残りを見せる */
export function NameField({ value, onInput, ...rest }) {
  const n = countChars(cleanName(value));
  return (
    <label class="field">
      <span class="field-head">表示名 <small class={n > NAME_MAX ? 'over' : ''}>{n}/{NAME_MAX}</small></span>
      <input {...rest} value={value} aria-invalid={n > NAME_MAX} onInput={(e) => onInput(e.target.value)} />
    </label>
  );
}

export const PRESENCE = { online: 'オンライン', away: '離席中', offline: 'オフライン' };

export const Avatars = ({ ids, size = 22 }) => (
  <span class="avatars">
    {ids.slice(0, 5).map((id) => S.users[id] && <span key={id} title={S.users[id].name}><Avatar user={S.users[id]} size={size} /></span>)}
    {ids.length > 5 && <small>+{ids.length - 5}</small>}
  </span>
);

export function FlowChip({ flow }) {
  return (
    <span class={`flow-chip f-${flow.mode}`}>
      {FLOW_MODES[flow.mode].emoji} {flowLabel(flow)}
      {flow.mute && <span title="通知オフ"><Icon name="mute" size={12} /></span>}
    </span>
  );
}

/** 残り時間・経過時間の表示を進めるための定期再描画 */
export function useTick(ms = 15000) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), ms);
    return () => clearInterval(t);
  }, [ms]);
}
export function flowTime(flow) {
  if (flow.until) return `あと${Math.max(1, Math.ceil((flow.until - Date.now()) / 60000))}分`;
  const min = Math.floor((Date.now() - flow.since) / 60000);
  return min < 1 ? 'たった今' : min < 60 ? `${min}分経過` : `${Math.floor(min / 60)}時間経過`;
}

export function Modal({ title, children, wide, onClose = () => set({ modal: null }) }) {
  const ref = useRef();
  useEffect(() => {
    const prev = document.activeElement;
    const box = ref.current;
    (box.querySelector('[data-autofocus]') || box).focus();
    const key = (e) => e.key === 'Escape' && !e.isComposing && onClose();
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('keydown', key);
      prev?.focus?.();
    };
  }, []);
  return (
    <div class="overlay" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div class={`modal${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={ref}>
        <header>
          <h2>{title}</h2>
          <button class="icon" onClick={onClose} aria-label="閉じる"><Icon name="close" /></button>
        </header>
        {children}
      </div>
    </div>
  );
}

export const fmtSize = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);
export const fmtTime = (ts) => new Date(ts).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });
export const fmtDay = (ts) => {
  const d = new Date(ts);
  const today = new Date();
  const yesterday = new Date(Date.now() - 86400000);
  if (d.toDateString() === today.toDateString()) return '今日';
  if (d.toDateString() === yesterday.toDateString()) return '昨日';
  return d.toLocaleDateString('ja-JP', { month: 'long', day: 'numeric', weekday: 'short' });
};
export const fileUrl = (f) => `/files/${f.id}`;
/** 日本語 IME の変換確定 Enter を送信と区別する */
export const isIme = (e) => e.isComposing || e.keyCode === 229;
