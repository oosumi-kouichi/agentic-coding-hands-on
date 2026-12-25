// 遊びの機能: 盛り上げ連打・ルーレット・紙吹雪
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { S, set, call, onFx } from './store.js';
import { emit } from './net.js';
import { Icon } from './icons.jsx';
import { Avatar, Modal, isIme } from './ui.jsx';
import { CHEERS } from '../../shared/flow.js';

export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const COLORS = ['#ff6a4d', '#ffcb2e', '#5aa9ff', '#a98bff', '#ff86bb', '#3fcf8e', '#2cc4c0'];
const rand = (a, b) => a + Math.random() * (b - a);

/** 使い捨ての要素を host に置いて動かし、終わったら消す */
function fling(host, el, style, frames, duration, easing = 'cubic-bezier(.15,.7,.4,1)') {
  Object.assign(el.style, { position: 'absolute', pointerEvents: 'none', zIndex: 8, ...style });
  host.append(el);
  el.animate(frames, { duration, easing }).finished.finally(() => el.remove());
}

export function confetti(host, x = '50%', y = '45%', count = 44) {
  if (calm()) return;
  for (let i = 0; i < count; i++) {
    const el = document.createElement('i');
    const a = rand(-Math.PI, 0);
    const d = rand(60, 230);
    const [dx, dy] = [Math.cos(a) * d, Math.sin(a) * d];
    fling(host, el, { left: x, top: y, width: '9px', height: `${rand(6, 15)}px`, background: COLORS[i % COLORS.length], borderRadius: i % 3 ? '2px' : '50%' }, [
      { transform: 'translate(0,0) scale(.4)', opacity: 1 },
      { transform: `translate(${dx}px,${dy}px) rotate(${rand(-300, 300)}deg)`, opacity: 1, offset: 0.45 },
      { transform: `translate(${dx * 1.25}px,${dy + 230}px) rotate(${rand(-800, 800)}deg)`, opacity: 0 },
    ], rand(1300, 2300));
  }
}

export function pop(host, emoji, x, y, count = 7) {
  if (calm()) return;
  for (let i = 0; i < count; i++) {
    const el = document.createElement('span');
    el.textContent = emoji;
    fling(host, el, { left: x, top: y, fontSize: `${rand(18, 34)}px`, lineHeight: 1 }, [
      { transform: 'translate(-50%,-50%) scale(.3)', opacity: 1 },
      { transform: `translate(calc(-50% + ${rand(-90, 90)}px), ${rand(-130, -40)}px) rotate(${rand(-50, 50)}deg)`, opacity: 0 },
    ], rand(700, 1300));
  }
}

// ---- 盛り上げ連打 ----
export function CheerButton({ channelId }) {
  const [open, setOpen] = useState(false);
  const ref = useRef();
  useEffect(() => {
    if (!open) return;
    const close = (e) => (e.type === 'keydown' ? e.key === 'Escape' : !ref.current.contains(e.target)) && setOpen(false);
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', close);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', close);
    };
  }, [open]);
  return (
    <span class="cheer" ref={ref}>
      {open && (
        <span class="cheer-pad">
          {CHEERS.map((e) => <button key={e} onClick={() => emit('cheer', { channelId, emoji: e })} aria-label={`${e} で盛り上げる`}>{e}</button>)}
          <small>連打でみんなの画面に飛びます</small>
        </span>
      )}
      <button class={`tool${open ? ' on' : ''}`} aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="party" size={16} /> 盛り上げる</button>
    </span>
  );
}

/** チャンネルを見ている全員の画面に舞う絵文字と、みんなで積み上げるコンボ */
export function Cheers({ channelId }) {
  const ref = useRef();
  const [combo, setCombo] = useState(null);
  useEffect(() => {
    let n = 0;
    let timer;
    let people = new Set();
    const off = onFx((msg) => {
      if (msg.t !== 'cheer' || msg.channelId !== channelId) return;
      n++;
      people.add(msg.userId);
      clearTimeout(timer);
      timer = setTimeout(() => {
        n = 0;
        people = new Set();
        setCombo(null);
      }, 2000);
      if (n >= 5) setCombo({ n, people: people.size });
      const host = ref.current;
      if (n % 30 === 0) confetti(host, '50%', '60%', 70);
      if (calm() || host.childElementCount > 90) return;
      const el = document.createElement('span');
      el.textContent = msg.emoji;
      const sway = rand(-60, 60);
      fling(host, el, { left: `${rand(8, 88)}%`, bottom: '-10px', fontSize: `${rand(28, 28 + Math.min(n, 30))}px`, lineHeight: 1.2 }, [
        { transform: 'translateY(0) scale(.4)', opacity: 0 },
        { transform: `translate(${sway}px, -18vh) scale(1.1)`, opacity: 1, offset: 0.2 },
        { transform: `translate(${-sway}px, -${rand(50, 78)}vh) rotate(${rand(-40, 40)}deg)`, opacity: 0 },
      ], rand(1800, 2900), 'ease-out');
    });
    return () => {
      off();
      clearTimeout(timer);
    };
  }, [channelId]);
  return (
    <div class="cheers" ref={ref}>
      {combo && (
        <div class={`combo${combo.n >= 30 ? ' max' : ''}`} style={{ '--n': Math.min(combo.n, 50) }}>
          <b key={combo.n}>{combo.n}</b> コンボ{combo.people > 1 && <small>{combo.people}人で</small>}
        </div>
      )}
    </div>
  );
}

// ---- ルーレット ----
const SPIN = 4600;
const point = (deg, r) => [100 + r * Math.sin((deg * Math.PI) / 180), 100 - r * Math.cos((deg * Math.PI) / 180)];

export function Roulette({ m }) {
  const { title, options, winner } = m.roulette;
  const seg = 360 / options.length;
  const final = 360 * 7 - (winner + 0.5) * seg;
  const left = () => (S.spins[m.id] && !calm() ? SPIN - (Date.now() - S.spins[m.id]) : 0);
  const [spinning, setSpinning] = useState(() => left() > 0);
  const wheel = useRef();
  const box = useRef();
  useLayoutEffect(() => {
    if (!spinning) return;
    const anim = wheel.current.animate([{ transform: 'rotate(0deg)' }, { transform: `rotate(${final}deg)` }], { duration: SPIN, easing: 'cubic-bezier(.1,.75,.12,1)' });
    anim.currentTime = SPIN - left(); // 途中で画面を開いた人も同じタイミングで止まる
    const t = setTimeout(() => {
      delete S.spins[m.id];
      setSpinning(false);
      if (box.current) confetti(box.current);
    }, left());
    return () => {
      clearTimeout(t);
      anim.cancel();
    };
  }, []);
  const win = options[winner];
  const winName = S.users[win.userId]?.name || win.label; // 改名後は今の名前で出す
  const again = () =>
    call('roulette', { channelId: m.channelId, parentId: m.parentId, title, ...(win.userId ? { members: options.map((o) => o.userId) } : { options: options.map((o) => o.label) }) });
  return (
    <div class="roulette" ref={box}>
      <div class="wheel">
        <svg viewBox="0 0 200 200" ref={wheel} style={{ transform: `rotate(${final}deg)` }} aria-hidden="true">
          {options.map((o, i) => {
            const [x1, y1] = point(i * seg, 98);
            const [x2, y2] = point((i + 1) * seg, 98);
            const [tx, ty] = point((i + 0.5) * seg, 64);
            const user = o.userId && S.users[o.userId];
            // 端数で最後と最初が同じ色になるときは別の色にずらす
            const color = COLORS[i === options.length - 1 && i % COLORS.length === 0 ? 3 : i % COLORS.length];
            return (
              <g key={i}>
                <path d={`M100 100L${x1} ${y1}A98 98 0 ${seg > 180 ? 1 : 0} 1 ${x2} ${y2}Z`} fill={color} />
                <text x={tx} y={ty} transform={`rotate(${(i + 0.5) * seg} ${tx} ${ty})`} text-anchor="middle" dominant-baseline="central" font-size={user ? 25 : options.length > 7 ? 10 : 13}>
                  {user ? user.avatar : o.label.length > 6 ? `${o.label.slice(0, 5)}…` : o.label}
                </text>
              </g>
            );
          })}
          <circle cx="100" cy="100" r="13" fill="#14161a" />
        </svg>
        <i class="pin" />
      </div>
      <div class="roulette-body">
        <small>{title}</small>
        <p class="winner" aria-live="polite">
          {spinning ? <span class="wait">{win.userId ? 'だれだ…？' : 'どれだ…？'}</span> : <>{win.userId && <Avatar user={S.users[win.userId]} size={34} />}{winName}</>}
        </p>
        <button class="btn small" disabled={spinning} onClick={again}>もう一度まわす</button>
      </div>
    </div>
  );
}

export function RouletteModal({ channelId, parentId }) {
  const ch = S.channels[channelId];
  const members = Object.values(S.users).filter((u) => ch.type === 'public' || ch.members.includes(u.id));
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState('members');
  const [picked, setPicked] = useState(() => members.filter((u) => u.presence !== 'offline').map((u) => u.id));
  const [text, setText] = useState('');
  const options = [...new Set(text.split(/[,、，\n]/).map((s) => s.trim()).filter(Boolean))];
  const count = kind === 'members' ? picked.length : options.length;
  const ok = count >= 2 && count <= 12;
  const go = async () => {
    if (ok && (await call('roulette', { channelId, parentId, title, ...(kind === 'members' ? { members: picked } : { options }) })) !== undefined) set({ modal: null });
  };
  return (
    <Modal title="ルーレットで決める">
      <label class="field">何を決める？<input data-autofocus value={title} maxLength={60} placeholder="例: 今日の議事録係" onInput={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && !isIme(e) && go()} /></label>
      <div class="seg" role="group" aria-label="候補の種類">
        {[['members', 'メンバーから'], ['options', '候補を書く']].map(([k, l]) => <button key={k} class={kind === k ? 'on' : ''} aria-pressed={kind === k} onClick={() => setKind(k)}>{l}</button>)}
      </div>
      {kind === 'members' ? (
        <div class="pick-members">
          {members.map((u) => (
            <label class="check" key={u.id}>
              <input type="checkbox" checked={picked.includes(u.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, u.id] : picked.filter((x) => x !== u.id))} />
              <Avatar user={u} size={26} dot /> {u.name}
            </label>
          ))}
        </div>
      ) : (
        <label class="field">候補（改行か「、」で区切る）<textarea rows={4} value={text} placeholder={'カレー\n寿司\nラーメン'} onInput={(e) => setText(e.target.value)} /></label>
      )}
      <footer>
        <small>{ok ? `${count}候補からひとつ選びます` : '候補は 2〜12 個にしてください'}</small>
        <span class="grow" />
        <button class="btn primary" disabled={!ok} onClick={go}>まわす</button>
      </footer>
    </Modal>
  );
}
