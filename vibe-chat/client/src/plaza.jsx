// 広場: チームの「いま」を歩いて見に行ける空間
import { useEffect, useRef, useState } from 'preact/hooks';
import { S, set, call, me, moveMe, onFx, openChannel, openDm, openDoc, setFlow } from './store.js';
import { emit } from './net.js';
import { Icon } from './icons.jsx';
import { calm, pop } from './fun.jsx';
import { Avatar, FlowChip, flowTime, isIme } from './ui.jsx';
import { FLOW_MODES } from '../../shared/flow.js';
import { ZONES, zoneAt } from '../../shared/plaza.js';

function Walker({ user, spot, selected, onSelect }) {
  const body = useRef();
  const first = useRef(true);
  useEffect(() => {
    if (first.current) return void (first.current = false);
    if (calm() || !spot.ms) return;
    const a = body.current.animate(
      [{ transform: 'rotate(0)' }, { transform: 'translateY(-7px) rotate(-7deg)' }, { transform: 'rotate(0)' }, { transform: 'translateY(-7px) rotate(7deg)' }, { transform: 'rotate(0)' }],
      { duration: 420, iterations: Math.max(1, Math.round(spot.ms / 420)) },
    );
    return () => a.cancel();
  }, [spot.x, spot.y]);
  const say = S.says[user.id];
  return (
    <button
      class={`walker${user.id === S.me ? ' mine' : ''}${selected ? ' sel' : ''}`}
      data-walker={user.id}
      style={{ left: `${spot.x}%`, top: `${spot.y}%`, transitionDuration: `${calm() ? 0 : spot.ms || 0}ms`, zIndex: say ? 200 : Math.round(spot.y) }}
      onClick={(e) => {
        e.stopPropagation();
        onSelect(user.id);
      }}
    >
      {say && <span class="say">{say.text}</span>}
      <span class="body" ref={body}><Avatar user={user} size={52} dot /></span>
      <span class="tag">{user.name}</span>
      {user.flow?.topic && <span class="topic">{user.flow.topic}</span>}
    </button>
  );
}

export function Plaza() {
  const field = useRef();
  const [sel, setSel] = useState(null);
  const [text, setText] = useState('');
  const lastKey = useRef(0);
  const mine = me();
  const my = S.spots[S.me];
  const here = zoneAt(my);
  const people = Object.values(S.users).filter((u) => u.presence !== 'offline' && S.spots[u.id]);
  const target = sel && sel !== S.me && people.find((u) => u.id === sel);

  useEffect(
    () =>
      onFx((msg) => {
        if (msg.t !== 'plaza:five') return;
        const [a, b] = [S.spots[msg.from], S.spots[msg.to]];
        if (!a || !b) return;
        pop(field.current, '🙌', `${(a.x + b.x) / 2}%`, `${(a.y + b.y) / 2 - 6}%`, 9);
        if (calm()) return;
        for (const id of [msg.from, msg.to]) {
          field.current.querySelector(`[data-walker="${id}"] .body`)?.animate([{ transform: 'none' }, { transform: 'translateY(-26px) scale(1.12)' }, { transform: 'none' }], { duration: 480, iterations: 2 });
        }
      }),
    [],
  );
  // 狭い画面では広場が横に長いので、自分のいる場所を見せる
  useEffect(() => {
    const box = field.current.parentElement;
    box.scrollTo({ left: (field.current.offsetWidth * my.x) / 100 - box.clientWidth / 2, behavior: calm() ? 'auto' : 'smooth' });
  }, [my.x]);

  const click = (e) => {
    const r = field.current.getBoundingClientRect();
    setSel(null);
    moveMe(((e.clientX - r.left) / r.width) * 100, ((e.clientY - r.top) / r.height) * 100);
  };
  const key = (e) => {
    const d = { ArrowLeft: [-4, 0], ArrowRight: [4, 0], ArrowUp: [0, -6], ArrowDown: [0, 6] }[e.key];
    if (!d) return;
    e.preventDefault();
    if (Date.now() - lastKey.current < 90) return;
    lastKey.current = Date.now();
    setSel(null);
    moveMe(S.spots[S.me].x + d[0], S.spots[S.me].y + d[1]);
  };
  const five = () => {
    const to = S.spots[target.id];
    const x = to.x + (my.x <= to.x && to.x > 9 ? -6 : 6);
    moveMe(x, to.y);
    // 隣まで歩いてからハイタッチする
    setTimeout(() => call('plaza:five', { userId: target.id }), calm() ? 0 : S.spots[S.me].ms);
    setSel(null);
  };
  const say = () => {
    if (!text.trim()) return;
    emit('plaza:say', { text });
    setText('');
  };
  const doc = target?.flow?.docId && S.docs[target.flow.docId];
  const ch = target?.flow?.channelId && S.channels[target.flow.channelId];

  return (
    <div class="plaza">
      <div class="plaza-scroll">
        <div class="field-map" ref={field} tabIndex={0} role="application" aria-label="広場。矢印キーかクリックで歩けます" onClick={click} onKeyDown={key}>
          {Object.entries(ZONES).map(([k, z], i) => (
            <div key={k} class={`zone f-${k}${here === k ? ' here' : ''}`} style={{ left: `${z.x - z.rx}%`, top: `${z.y - z.ry}%`, width: `${z.rx * 2}%`, height: `${z.ry * 2}%`, '--i': i }}>
              <b>{z.name}</b>
              <small>{FLOW_MODES[k].name}</small>
              <span class="prop">{z.prop}</span>
            </div>
          ))}
          {people.map((u) => <Walker key={u.id} user={u} spot={S.spots[u.id]} selected={sel === u.id} onSelect={(id) => (id === S.me ? set({ modal: { type: 'flow' } }) : setSel(sel === id ? null : id))} />)}
        </div>
      </div>
      <div class="plaza-bar">
        {target ? (
          <div class="plaza-card">
            <Avatar user={target} size={38} dot />
            <div class="who">
              <b>{target.name}</b>
              {target.flow ? <span><FlowChip flow={target.flow} /> <small>{flowTime(target.flow)}</small></span> : <small>{target.status ? `${target.status.emoji} ${target.status.text}` : 'フロー未設定'}</small>}
            </div>
            <button class="btn primary small" onClick={five}>🙌 ハイタッチ</button>
            {doc && <button class="btn small" onClick={() => openDoc(doc.id)}><Icon name="doc" size={15} /> 資料を開く</button>}
            {ch && <button class="btn small" onClick={() => openChannel(ch.id)}><Icon name="arrow" size={15} /> {ch.name} に合流</button>}
            <button class="btn small" onClick={() => openDm(target.id)}>DM</button>
          </div>
        ) : here && mine.flow?.mode !== here ? (
          <div class="plaza-card">
            <span class="who"><b>{ZONES[here].name}に来ました</b><small>「{FLOW_MODES[here].name}」としてチームに共有できます</small></span>
            <button class={`btn primary small f-${here}`} onClick={() => set({ modal: { type: 'flow', mode: here } })}>{FLOW_MODES[here].emoji} ここではじめる</button>
          </div>
        ) : !here && mine.flow ? (
          <div class="plaza-card">
            <span class="who"><b>エリアを離れました</b><small>「{FLOW_MODES[mine.flow.mode].name}」は続いています</small></span>
            <button class="btn small" onClick={() => setFlow({})}>フローを終える</button>
          </div>
        ) : null}
        <form class="say-form" onSubmit={(e) => (e.preventDefault(), say())}>
          <input value={text} maxLength={40} aria-label="広場でひとこと" placeholder="広場でひとこと…（記録に残りません）" onInput={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && isIme(e) && e.preventDefault()} />
          <button class="btn primary small" disabled={!text.trim()}>話す</button>
        </form>
      </div>
    </div>
  );
}
