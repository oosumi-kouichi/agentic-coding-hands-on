// 拡張ステータス「フロー」: 設定モーダルとチームのフローボード
import { useState } from 'preact/hooks';
import { S, set, call, me, openChannel, openDm, openDoc, setFlow, channelInfo } from './store.js';
import { Avatar, FlowChip, Modal, NameField, PRESENCE, flowTime, fmtTime, isIme, useTick } from './ui.jsx';
import { Plaza } from './plaza.jsx';
import { Icon } from './icons.jsx';
import { FLOW_MODES, flowLabel } from '../../shared/flow.js';
import { cleanName, nameError } from '../../shared/name.js';

export function FlowModal({ mode: wanted }) {
  const cur = me().flow;
  const [mode, setMode] = useState(wanted || cur?.mode || 'focus');
  const [topic, setTopic] = useState(wanted && wanted !== cur?.mode ? '' : cur?.topic || '');
  const [minutes, setMinutes] = useState(0);
  const [mute, setMute] = useState(!!cur?.mute && cur.mode !== 'focus');
  const [link, setLink] = useState(cur?.channelId || '');
  const def = FLOW_MODES[mode];
  const submit = async () => {
    // モードも話題も変えていなければ、紐づくドキュメントを引き継ぐ
    const docId = cur?.mode === mode && cur.topic === topic.trim() ? cur.docId : null;
    if (await setFlow({ mode, topic, minutes, mute, channelId: link || null, docId })) set({ modal: null });
  };
  return (
    <Modal title="いまのフローを共有">
      <div class="modes">
        {Object.entries(FLOW_MODES).map(([k, f]) => (
          <button key={k} class={`f-${k}${mode === k ? ' on' : ''}`} aria-pressed={mode === k} onClick={() => setMode(k)}>
            <span>{f.emoji}</span>{f.name}
          </button>
        ))}
      </div>
      <label class="field">
        何をしている？
        <input data-autofocus value={topic} maxLength={60} placeholder={def.hint} onInput={(e) => setTopic(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && !isIme(e) && submit()} />
      </label>
      <div class="field">
        いつまで？
        <div class="seg">
          {[[0, '解除するまで'], [25, '25分'], [60, '1時間'], [120, '2時間']].map(([v, l]) => (
            <button key={v} class={minutes === v ? 'on' : ''} aria-pressed={minutes === v} onClick={() => setMinutes(v)}>{l}</button>
          ))}
        </div>
      </div>
      {mode !== 'focus' && (
        <label class="field">
          合流先（任意）
          <select value={link} onChange={(e) => setLink(e.target.value)}>
            <option value="">指定しない（DM で声をかけてもらう）</option>
            {Object.values(S.channels).filter((c) => c.type !== 'dm').map((c) => <option key={c.id} value={c.id}>{channelInfo(c).icon} {c.name}</option>)}
          </select>
        </label>
      )}
      {def.mute ? (
        <p class="note"><Icon name="mute" size={15} /> 通知をオフにします。解除すると、その間に届いたメンションや DM をまとめて表示します。</p>
      ) : (
        <label class="check"><input type="checkbox" checked={mute} onChange={(e) => setMute(e.target.checked)} /> 通知もオフにする</label>
      )}
      <div class="preview-line">こう見えます: <FlowChip flow={{ mode, topic: topic.trim(), mute: def.mute || mute }} /></div>
      <footer>
        {cur && <button class="btn" onClick={() => (setFlow({}), set({ modal: null }))}>フローを解除</button>}
        <span class="grow" />
        <button class={`btn primary f-${mode}`} onClick={submit}>共有する</button>
      </footer>
    </Modal>
  );
}

export function StatusModal() {
  const cur = me().status;
  const [emoji, setEmoji] = useState(cur?.emoji || '💬');
  const [text, setText] = useState(cur?.text || '');
  const [name, setName] = useState(me().name);
  const newName = cleanName(name);
  const renamed = newName !== me().name;
  const ok = !renamed || !nameError(newName); // 上限変更前からの長い名前でもステータスは変えられる
  const save = async (status) => {
    if (!ok) return;
    if (renamed && (await call('rename', { name: newName })) === undefined) return;
    if ((status.text || '') !== (cur?.text || '') || (status.emoji && status.emoji !== cur?.emoji)) {
      if ((await call('status', status)) === undefined) return;
    }
    set({ modal: null });
  };
  const submit = () => save(text.trim() ? { emoji, text: text.trim() } : {});
  const onEnter = (e) => e.key === 'Enter' && !isIme(e) && submit();
  return (
    <Modal title="プロフィール">
      <NameField value={name} onInput={setName} onKeyDown={onEnter} />
      <p class="note">変更すると、過去のメッセージにも新しい名前が表示されます。</p>
      <h3>カスタムステータス</h3>
      <div class="emoji-row">
        {['💬', '🏠', '🚃', '🌴', '🤒', '🍱', '🔥', '🎧', '🚀', '😴'].map((e) => (
          <button key={e} class={emoji === e ? 'on' : ''} aria-pressed={emoji === e} onClick={() => setEmoji(e)}>{e}</button>
        ))}
      </div>
      <label class="field">
        ひとこと
        <input data-autofocus value={text} maxLength={60} placeholder="例: 今日は在宅です" onInput={(e) => setText(e.target.value)} onKeyDown={onEnter} />
      </label>
      <footer>
        {cur && <button class="btn" onClick={() => save({})}>ステータスをクリア</button>}
        <span class="grow" />
        <button class="btn primary" disabled={!ok} onClick={submit}>保存</button>
      </footer>
    </Modal>
  );
}

function FlowCard({ user }) {
  const { flow } = user;
  const isMe = user.id === S.me;
  const ch = flow.channelId && S.channels[flow.channelId];
  const doc = flow.docId && S.docs[flow.docId];
  return (
    <div class={`flow-card f-${flow.mode}`}>
      <div class="flow-card-head">
        <Avatar user={user} size={40} dot />
        <div>
          <b>{user.name}{isMe && '（自分）'}</b>
          <small>{flowTime(flow)}{flow.mute && '・通知オフ'}</small>
        </div>
      </div>
      <p class="flow-title">{flowLabel(flow)}</p>
      <span class="flow-mark" aria-hidden="true">{FLOW_MODES[flow.mode].emoji}</span>
      <div class="flow-actions">
        {doc && <button class="btn small" onClick={() => openDoc(doc.id)}><Icon name="doc" size={15} /> 資料を開く</button>}
        {ch && <button class="btn small" onClick={() => openChannel(ch.id)}><Icon name="arrow" size={15} /> {ch.name} に合流</button>}
        {isMe ? (
          <button class="btn small" onClick={() => set({ modal: { type: 'flow' } })}>変更</button>
        ) : (
          <button class="btn small" onClick={() => openDm(user.id)}>{flow.mute ? 'DM を残す' : '声をかける'}</button>
        )}
      </div>
    </div>
  );
}

export function FlowBoard({ menu }) {
  useTick();
  const users = Object.values(S.users);
  const flowing = users.filter((u) => u.flow && u.presence !== 'offline').sort((a, b) => b.flow.since - a.flow.since);
  const others = users.filter((u) => !u.flow && u.presence !== 'offline');
  return (
    <main class="main">
      <header class="bar">
        {menu}
        <h1>フローボード</h1>
        <div class="seg" role="group" aria-label="表示の切り替え">
          {[['plaza', '広場'], ['list', '一覧']].map(([k, l]) => (
            <button key={k} class={S.boardTab === k ? 'on' : ''} aria-pressed={S.boardTab === k} onClick={() => set({ boardTab: k })}>{l}</button>
          ))}
        </div>
        <span class="grow" />
        <button class="btn primary small" onClick={() => set({ modal: { type: 'flow' } })}>{me().flow ? 'フローを変更' : 'フローを共有'}</button>
      </header>
      {S.boardTab === 'plaza' ? <Plaza /> : <div class="board">
        {flowing.length ? (
          <div class="flow-grid">{flowing.map((u) => <FlowCard key={u.id} user={u} />)}</div>
        ) : (
          <div class="empty">
            <h2>まだ誰もフローを共有していません</h2>
            <p>「〇〇についてブレスト中」「資料××作成中」のように、いまの活動を共有してみましょう。</p>
          </div>
        )}
        <div class="board-cols">
          <section>
            <h3>フロー未設定のメンバー</h3>
            {others.length === 0 && <p class="muted">いません</p>}
            {others.map((u) => (
              <div class="row" key={u.id}>
                <Avatar user={u} size={28} dot /> <b>{u.name}</b>
                <small>{u.status ? `${u.status.emoji} ${u.status.text}` : PRESENCE[u.presence]}</small>
              </div>
            ))}
          </section>
          <section>
            <h3>最近のフロー</h3>
            {S.flowLog.length === 0 && <p class="muted">履歴はまだありません</p>}
            {S.flowLog.slice(0, 15).map((e) => (
              <div class="row" key={e.id}>
                <time>{fmtTime(e.ts)}</time> <b>{S.users[e.userId]?.name}</b> <span>{FLOW_MODES[e.mode].emoji} {flowLabel(e)}</span>
              </div>
            ))}
          </section>
        </div>
      </div>}
    </main>
  );
}
