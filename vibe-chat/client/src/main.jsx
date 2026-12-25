import { render as mount } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import './fonts.css';
import './style.css';
import { S, start, useStore, set, call, me, join, resume, logout, knownUsers, channelInfo, isGroupDm, openChannel, openDm, openDoc, dismiss, muted } from './store.js';
import { emit } from './net.js';
import { Avatar, Avatars, FlowChip, Markdown, Modal, NameField, PRESENCE, fileUrl, flowTime, fmtSize, fmtTime, isIme, useTick } from './ui.jsx';
import { Cheers, RouletteModal } from './fun.jsx';
import { Composer, DropZone, MessageList, ThreadPanel } from './chat.jsx';
import { DocPanel } from './doc.jsx';
import { Icon } from './icons.jsx';
import { isDark, toggleTheme } from './theme.js';
import { FLOW_MODES, flowLabel } from '../../shared/flow.js';
import { DM_MAX, cleanName, nameError } from '../../shared/name.js';
import { FlowBoard, FlowModal, StatusModal } from './flow.jsx';

const AVATARS = ['🦊', '🐼', '🐸', '🦉', '🐙', '🦄', '🐯', '🐧', '🦖', '🐝', '🌵', '🍄'];

const DEMO = [
  { mode: 'brainstorm', topic: '新機能の名前' },
  { mode: 'writing', topic: '提案書' },
  { mode: 'focus', topic: 'API 設計' },
  { mode: 'help', topic: 'デザイン' },
  { mode: 'review', topic: '議事録' },
];

function Login() {
  const [name, setName] = useState('');
  const [avatar, setAvatar] = useState(() => AVATARS[Math.floor(Math.random() * AVATARS.length)]);
  const [error, setError] = useState('');
  const known = knownUsers();
  // 背景がフローの色に変わっていく様子を見せる（動きを減らす設定なら止める）
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const t = setInterval(() => setStep((n) => n + 1), 3200);
    return () => clearInterval(t);
  }, []);
  const demo = DEMO[step % DEMO.length];
  const run = (p) => p.catch((e) => setError(e.message));
  return (
    <div class={`login f-${demo.mode}`}>
      <section class="hero" aria-hidden="true">
        <div class="logo"><i /> Vibe Chat</div>
        <p class="hero-flow" key={step}><span>{FLOW_MODES[demo.mode].emoji}</span>{flowLabel(demo)}</p>
        <p class="hero-note">いま何をしているかが、色でつながる。</p>
      </section>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          run(join(name, avatar));
        }}
      >
        <h1>話す、見せる、<br />一緒に書く。</h1>
        {known.length > 0 && (
          <div class="known">
            {known.map((k) => (
              <button type="button" class="btn" key={k.token} onClick={() => run(resume(k.token))}>
                <Avatar user={k} size={26} /> {k.name} として続ける
              </button>
            ))}
            <p class="or">または新しいメンバーとして参加</p>
          </div>
        )}
        <NameField value={name} autofocus placeholder="例: 山田" onInput={(v) => (setName(v), setError(''))} />
        <div class="field">
          アイコン
          <div class="emoji-row">
            {AVATARS.map((a) => <button type="button" key={a} class={a === avatar ? 'on' : ''} aria-pressed={a === avatar} onClick={() => setAvatar(a)}>{a}</button>)}
          </div>
        </div>
        {error && <p class="error" role="alert">{error}</p>}
        <button class="btn primary big" disabled={!!nameError(cleanName(name)) || !S.connected}>参加する</button>
      </form>
    </div>
  );
}

function ChannelRow({ ch }) {
  const { name, peers } = channelInfo(ch);
  const unread = S.unread[ch.id];
  const on = S.view === 'chat' && S.current === ch.id;
  return (
    <button class={`nav${on ? ' on' : ''}${unread ? ' unread' : ''}`} onClick={() => openChannel(ch.id)}>
      {peers ? <Avatars ids={peers.map((u) => u.id)} size={24} /> : <span class="nav-icon"><Icon name={ch.type === 'private' ? 'lock' : 'hash'} /></span>}
      <span class="nav-name">{name}</span>
      {unread && <span class={`badge${unread.mention && !muted() ? ' hot' : ''}`}>{unread.mention || unread.count}</span>}
    </button>
  );
}

function Sidebar() {
  const mine = me();
  const channels = Object.values(S.channels);
  const groups = channels.filter((c) => c.type !== 'dm').sort((a, b) => a.createdAt - b.createdAt);
  const dms = channels.filter((c) => c.type === 'dm' && !isGroupDm(c));
  const groupDms = channels.filter(isGroupDm).sort((a, b) => a.createdAt - b.createdAt);
  const rank = { online: 0, away: 1, offline: 2 };
  const others = Object.values(S.users).filter((u) => u.id !== S.me).sort((a, b) => rank[a.presence] - rank[b.presence] || a.name.localeCompare(b.name, 'ja'));
  const dmOf = (id) => dms.find((c) => c.members.includes(id));
  return (
    <nav class={`sidebar${S.sidebar ? ' open' : ''}`} aria-label="チャンネル">
      <div class="logo"><i /> Vibe Chat</div>
      <button class={`nav board-link${S.view === 'flow' ? ' on' : ''}`} onClick={() => set({ view: 'flow', panel: null, sidebar: false })}>
        <span class="nav-icon"><Icon name="flow" /></span><span class="nav-name">フローボード</span>
      </button>
      <div class="nav-scroll">
        <h3>グループ <button class="icon" onClick={() => set({ modal: { type: 'group' } })} aria-label="グループを作成" title="グループを作成"><Icon name="plus" size={16} /></button></h3>
        {groups.map((c) => <ChannelRow key={c.id} ch={c} />)}
        <h3>グループ DM <button class="icon" onClick={() => set({ modal: { type: 'dm' } })} aria-label="グループ DM を始める" title="グループ DM を始める"><Icon name="plus" size={16} /></button></h3>
        {groupDms.map((c) => <ChannelRow key={c.id} ch={c} />)}
        <h3>メンバー（DM）</h3>
        {others.length === 0 && <p class="muted pad">別のタブでこのページを開くと、別メンバーとして参加して試せます。</p>}
        {others.map((u) => {
          const dm = dmOf(u.id);
          const unread = dm && S.unread[dm.id];
          const on = dm && S.view === 'chat' && S.current === dm.id;
          return (
            <button key={u.id} class={`nav member${on ? ' on' : ''}${unread ? ' unread' : ''}${u.presence === 'offline' ? ' off' : ''}`} onClick={() => openDm(u.id)}>
              <Avatar user={u} size={30} dot />
              <span class="nav-name">
                {u.name}
                {u.flow ? <FlowChip flow={u.flow} /> : u.status && <small>{u.status.emoji} {u.status.text}</small>}
              </span>
              {unread && <span class={`badge${muted() ? '' : ' hot'}`}>{unread.count}</span>}
            </button>
          );
        })}
      </div>
      <div class="me-box">
        <button class="me-flow" onClick={() => set({ modal: { type: 'flow' } })}>
          {mine.flow ? <><FlowChip flow={mine.flow} /><small>{flowTime(mine.flow)}</small></> : <><span>いまのフローを共有する</span><Icon name="flow" size={16} /></>}
        </button>
        <div class="me-row">
          <Avatar user={mine} size={34} dot />
          <button class="me-name" onClick={() => set({ modal: { type: 'status' } })} title="名前とステータスを変更">
            <b>{mine.name}</b>
            <small>{mine.status ? `${mine.status.emoji} ${mine.status.text}` : 'ステータスを設定'}</small>
          </button>
          {'Notification' in window && Notification.permission === 'default' && (
            <button class="icon" title="デスクトップ通知を許可" aria-label="デスクトップ通知を許可" onClick={() => Notification.requestPermission().then(() => set({}))}><Icon name="bell" /></button>
          )}
          <button class="icon" onClick={() => (toggleTheme(), set({}))} title="ライト / ダークを切り替える" aria-label="ライト / ダークを切り替える"><Icon name={isDark() ? 'sun' : 'moon'} /></button>
          <button class="icon" onClick={logout} title="メンバーを切り替える" aria-label="メンバーを切り替える"><Icon name="swap" /></button>
        </div>
      </div>
    </nav>
  );
}

function Chat({ menu }) {
  const ch = S.channels[S.current];
  const { name, icon, peer, peers } = channelInfo(ch);
  const mutedPeers = (peers || []).filter((u) => u.flow?.mute);
  const box = S.messages[ch.id];
  const label = peers ? peers.map((u) => `${u.name} さん`).join('、') : `${icon === '#' ? '#' : ''}${name}`;
  const shelf = S.panel?.type === 'shelf';
  return (
    <DropZone key={ch.id} channelId={ch.id} label={label} class="main">
      <header class="bar">
        {menu}
        {peer ? <Avatar user={peer} size={30} dot /> : <span class="bar-icon"><Icon name={peers ? 'users' : ch.type === 'private' ? 'lock' : 'hash'} /></span>}
        <h1>{name}</h1>
        <span class="sub">
          {peer ? (peer.flow ? <FlowChip flow={peer.flow} /> : peer.status ? `${peer.status.emoji} ${peer.status.text}` : PRESENCE[peer.presence]) : peers ? `${ch.members.length}人のグループ DM` : ch.topic}
        </span>
        <span class="grow" />
        {peers && !peer && <Avatars ids={ch.members} size={22} />}
        {ch.type === 'private' && (
          <button class="tool" onClick={() => set({ modal: { type: 'members', channelId: ch.id } })}><Avatars ids={ch.members} size={22} /> メンバー</button>
        )}
        <button class={`tool${shelf ? ' on' : ''}`} aria-pressed={shelf} onClick={() => set({ panel: shelf ? null : { type: 'shelf', id: ch.id } })}><Icon name="shelf" size={16} /> 共有物</button>
      </header>
      <MessageList
        list={box?.list}
        channelId={ch.id}
        hasMore={box?.hasMore}
        empty={
          <div class="empty">
            <h2>{peers ? `${label}との会話を始めましょう` : `${label} へようこそ`}</h2>
            <p>メッセージを送るほか、こんなこともできます。</p>
            <ul>
              <li>ファイルをこの画面にドラッグ＆ドロップして共有</li>
              <li><code>/doc 議事録</code> と入力して、一緒に書けるドキュメントを作成</li>
              <li><code>/pick 議事録係</code> で担当をルーレットで決める</li>
              <li><code>/focus 25</code> で 25 分の集中モードを開始</li>
            </ul>
          </div>
        }
      />
      <Cheers channelId={ch.id} />
      {mutedPeers.length > 0 && <p class="mute-note"><Icon name="mute" size={15} /> {mutedPeers.map((u) => `${u.name} さん`).join('、')}は通知をオフにしています。メッセージは届きますが、通知されるのは解除後です。</p>}
      <Composer key={ch.id} channelId={ch.id} placeholder={`${label} へメッセージ`} />
    </DropZone>
  );
}

function Shelf({ id }) {
  const [files, setFiles] = useState(null);
  const box = S.messages[id]?.list;
  useEffect(() => {
    let live = true;
    call('channel:files', { channelId: id }).then((f) => live && f && setFiles(f));
    return () => (live = false);
  }, [id, box]);
  const docs = Object.values(S.docs).filter((d) => d.channelId === id).sort((a, b) => b.updatedAt - a.updatedAt);
  return (
    <section class="panel">
      <header class="bar">
        <h2>共有物</h2>
        <span class="grow" />
        <button class="icon" onClick={() => set({ panel: null })} aria-label="共有物を閉じる"><Icon name="close" /></button>
      </header>
      <div class="shelf">
        <h3>ドキュメント</h3>
        {docs.length === 0 && <p class="muted">まだありません</p>}
        {docs.map((d) => (
          <button class="nav" key={d.id} onClick={() => openDoc(d.id)}><span class="nav-icon"><Icon name="doc" /></span><span class="nav-name">{d.title}</span><Avatars ids={d.editors} size={18} /></button>
        ))}
        <h3>ファイル</h3>
        {files?.length === 0 && <p class="muted">まだありません</p>}
        {files?.map((f) => (
          <button class="nav" key={f.id} onClick={() => set({ modal: { type: 'file', file: f } })}><span class="nav-icon"><Icon name={f.kind} /></span><span class="nav-name">{f.name}</span><small>{fmtSize(f.size)}</small></button>
        ))}
      </div>
    </section>
  );
}

const PREVIEW_BYTES = 200 * 1024;

function FileModal({ file }) {
  const [text, setText] = useState(null);
  const url = fileUrl(file);
  const isText = file.kind === 'text' || file.kind === 'markdown';
  useEffect(() => {
    emit('file:view', { fileId: file.id });
    return () => emit('file:view', {});
  }, [file.id, S.epoch]);
  useEffect(() => {
    if (!isText) return;
    fetch(url, { headers: { range: `bytes=0-${PREVIEW_BYTES - 1}` } })
      .then((r) => (r.ok || r.status === 416 ? (r.status === 416 ? '' : r.text()) : Promise.reject()))
      .then(setText, () => setText('（プレビューを読み込めませんでした）'));
  }, [file.id]);
  const viewers = S.viewers[file.id] || [];
  return (
    <Modal title={file.name} wide>
      <div class="file-meta">
        {fmtSize(file.size)}・{S.users[file.userId]?.name} が共有
        {viewers.length > 1 && <span class="live"><Avatars ids={viewers} size={20} /> {viewers.length}人で閲覧中</span>}
        <span class="grow" />
        <a class="btn small" href={`${url}?dl`} download={file.name}><Icon name="download" size={15} /> ダウンロード</a>
      </div>
      <div class={`file-view k-${file.kind}`}>
        {file.kind === 'image' && <img src={url} alt={file.name} />}
        {file.kind === 'video' && <video src={url} controls />}
        {file.kind === 'audio' && <audio src={url} controls />}
        {file.kind === 'pdf' && <iframe src={url} title={file.name} />}
        {isText && text === null && <p class="muted">読み込み中…</p>}
        {file.kind === 'markdown' && text !== null && <Markdown text={text} />}
        {file.kind === 'text' && text !== null && <pre>{text}</pre>}
        {file.kind === 'other' && <p class="muted">この形式はプレビューできません。ダウンロードして開いてください。</p>}
        {isText && file.size > PREVIEW_BYTES && <p class="muted">先頭 200KB のみ表示しています。</p>}
      </div>
    </Modal>
  );
}

function PickMembers({ exclude, value, onChange, max = Infinity }) {
  const list = Object.values(S.users).filter((u) => !exclude.includes(u.id));
  if (!list.length) return <p class="muted">追加できるメンバーがいません</p>;
  return (
    <div class="pick-members">
      {list.map((u) => (
        <label class="check" key={u.id}>
          <input type="checkbox" checked={value.includes(u.id)} disabled={!value.includes(u.id) && value.length >= max} onChange={(e) => onChange(e.target.checked ? [...value, u.id] : value.filter((x) => x !== u.id))} />
          <Avatar user={u} size={24} /> {u.name}
        </label>
      ))}
    </div>
  );
}

function GroupModal() {
  const [name, setName] = useState('');
  const [topic, setTopic] = useState('');
  const [priv, setPriv] = useState(false);
  const [members, setMembers] = useState([]);
  const create = async () => {
    const ch = await call('channel:create', { name, topic, private: priv, members });
    if (!ch) return;
    S.channels[ch.id] = ch;
    set({ modal: null });
    openChannel(ch.id);
  };
  return (
    <Modal title="グループを作成">
      <label class="field">グループ名<input data-autofocus value={name} maxLength={40} placeholder="例: 新機能プロジェクト" onInput={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && !isIme(e) && name.trim() && create()} /></label>
      <label class="field">説明（任意）<input value={topic} maxLength={100} onInput={(e) => setTopic(e.target.value)} /></label>
      <label class="check"><input type="checkbox" checked={priv} onChange={(e) => setPriv(e.target.checked)} /> <Icon name="lock" size={15} /> 選んだメンバーだけの非公開グループにする</label>
      {priv && <PickMembers exclude={[S.me]} value={members} onChange={setMembers} />}
      <footer><span class="grow" /><button class="btn primary" disabled={!name.trim()} onClick={create}>作成する</button></footer>
    </Modal>
  );
}

function DmModal() {
  const [members, setMembers] = useState([]);
  const max = DM_MAX - 1;
  const start = async () => (await openDm(...members)) && set({ modal: null });
  return (
    <Modal title="グループ DM を始める">
      <p class="note">自分を含めて{DM_MAX}人まで参加できます。相手を{max}人選んでください。</p>
      <PickMembers exclude={[S.me]} value={members} onChange={setMembers} max={max} />
      <footer><span class="grow" /><button class="btn primary" disabled={members.length !== max} onClick={start}>始める</button></footer>
    </Modal>
  );
}

function MembersModal({ channelId }) {
  const [add, setAdd] = useState([]);
  const ch = S.channels[channelId];
  if (!ch) return null;
  return (
    <Modal title={`${ch.name} のメンバー`}>
      {ch.members.map((id) => <div class="row" key={id}><Avatar user={S.users[id]} size={28} dot /> <b>{S.users[id]?.name}</b></div>)}
      <h3>メンバーを追加</h3>
      <PickMembers exclude={ch.members} value={add} onChange={setAdd} />
      <footer>
        <button class="btn danger" onClick={() => confirm('このグループから退出しますか？') && (call('channel:leave', { channelId }), set({ modal: null }))}>退出する</button>
        <span class="grow" />
        <button class="btn primary" disabled={!add.length} onClick={async () => (await call('channel:invite', { channelId, members: add })) !== undefined && set({ modal: null })}>追加する</button>
      </footer>
    </Modal>
  );
}

const MissedModal = ({ items }) => (
  <Modal title="おかえりなさい">
    <p class="note">通知オフの間に {items.length} 件届いていました。</p>
    <div class="missed">
      {items.map((t, i) => (
        <button class="nav member" key={i} onClick={() => (set({ modal: null }), t.open())}>
          <Avatar user={t.user} size={30} /><span class="nav-name"><b>{t.title}</b><small>{t.text}</small></span><time>{fmtTime(t.ts)}</time>
        </button>
      ))}
    </div>
  </Modal>
);

const MODALS = { flow: FlowModal, status: StatusModal, group: GroupModal, dm: DmModal, members: MembersModal, file: FileModal, missed: MissedModal, roulette: RouletteModal };

function App() {
  useStore();
  useTick();
  if (S.phase === 'loading') return <div class="login"><p class="muted">接続中…</p></div>;
  if (S.phase === 'login') return <Login />;
  const menu = <button class="icon menu" onClick={() => set({ sidebar: true })} aria-label="メニューを開く"><Icon name="menu" /></button>;
  const { panel, modal } = S;
  const ModalBody = modal && MODALS[modal.type];
  return (
    <div class={`app${me().flow ? ` f-${me().flow.mode}` : ''}${panel ? ` has-panel p-${panel.type}` : ''}`}>
      <Sidebar />
      {S.sidebar && <div class="scrim" onClick={() => set({ sidebar: false })} />}
      {S.view === 'flow' ? <FlowBoard menu={menu} /> : <Chat menu={menu} />}
      {panel?.type === 'thread' && <ThreadPanel key={panel.id} id={panel.id} channelId={panel.channelId} />}
      {panel?.type === 'doc' && <DocPanel key={panel.id} id={panel.id} />}
      {panel?.type === 'shelf' && <Shelf key={panel.id} id={panel.id} />}
      {ModalBody && <ModalBody {...modal} />}
      {!S.connected && <div class="offline" role="status">接続が切れました。再接続しています…</div>}
      <div class={`toasts on-${S.view}`} aria-live="polite">
        {S.toasts.map((t) => (
          <button key={t.id} class={`toast${t.error ? ' err' : ''}`} onClick={() => (dismiss(t.id), t.open?.())}>
            {t.user && <Avatar user={t.user} size={30} />}
            <span><b>{t.title}</b>{t.text && <small>{t.text}</small>}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

// ドロップ領域の外に落としてもブラウザがファイルを開いて画面遷移しないようにする
for (const ev of ['dragover', 'drop']) window.addEventListener(ev, (e) => e.preventDefault());

mount(<App />, document.getElementById('app'));
start();
