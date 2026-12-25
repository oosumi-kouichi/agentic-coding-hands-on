// メッセージ一覧・入力欄・スレッド
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { S, set, call, me, toast, uploadFiles, openThread, toggleThread, openDoc, createDoc, loadOlder, setFlow } from './store.js';
import { Icon } from './icons.jsx';
import { emit, request } from './net.js';
import { NAME_MAX, countChars } from '../../shared/name.js';
import { CheerButton, Roulette } from './fun.jsx';
import { Avatar, Avatars, Markdown, fmtDay, fmtSize, fmtTime, fileUrl, isIme } from './ui.jsx';

const QUICK = ['👍', '❤️', '😂', '🎉', '👀', '🙏'];

function FileCard({ file }) {
  const open = () => set({ modal: { type: 'file', file } });
  const viewers = (S.viewers[file.id] || []).filter((id) => id !== S.me);
  return (
    <div class="file-wrap">
      {file.kind === 'image' ? (
        <button class="file-image" onClick={open} aria-label={`${file.name} をプレビュー`}>
          <img src={fileUrl(file)} alt={file.name} loading="lazy" />
        </button>
      ) : (
        <button class="card" onClick={open}>
          <span class="card-icon"><Icon name={file.kind} size={22} /></span>
          <span class="card-body">
            <b>{file.name}</b>
            <small>{fmtSize(file.size)}・クリックで{file.kind === 'other' ? '詳細' : 'プレビュー'}</small>
          </span>
        </button>
      )}
      {viewers.length > 0 && <span class="live"><Avatars ids={viewers} size={18} /> 閲覧中</span>}
    </div>
  );
}

function DocCard({ id }) {
  const doc = S.docs[id];
  if (!doc) return null;
  return (
    <button class="card doc-card" onClick={() => openDoc(id)}>
      <span class="card-icon"><Icon name="doc" size={22} /></span>
      <span class="card-body">
        <b>{doc.title}</b>
        <span class="snippet">{doc.snippet || 'まだ空のドキュメントです。クリックして一緒に書き始めましょう。'}</span>
        {doc.editors.length > 0 ? (
          <span class="live"><Avatars ids={doc.editors} size={18} /> 編集中</span>
        ) : (
          <small>共同編集ドキュメント・クリックで開く</small>
        )}
      </span>
    </button>
  );
}

function Editor({ m, done }) {
  const [text, setText] = useState(m.text);
  const save = async () => {
    if (text.trim() && (await call('edit', { channelId: m.channelId, id: m.id, text })) === undefined) return;
    done();
  };
  return (
    <div class="edit">
      <textarea
        value={text}
        aria-label="メッセージを編集"
        ref={(el) => el && document.activeElement !== el && !el.dataset.f && ((el.dataset.f = 1), el.focus())}
        onInput={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (isIme(e)) return;
          if (e.key === 'Escape') done();
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            save();
          }
        }}
      />
      <button class="btn small" onClick={done}>キャンセル</button>
      <button class="btn small primary" onClick={save}>保存</button>
    </div>
  );
}

function Message({ m, compact, inThread }) {
  const [editing, setEditing] = useState(false);
  const [picker, setPicker] = useState(false);
  const user = S.users[m.userId];
  const mine = m.userId === S.me;
  const react = (emoji) => {
    setPicker(false);
    call('react', { channelId: m.channelId, id: m.id, emoji });
  };
  const remove = () => confirm('このメッセージを削除しますか？添付ファイルも削除されます。') && call('delete', { channelId: m.channelId, id: m.id });
  const open = !inThread && !!m.thread && !!S.expanded[m.id];
  const repliesId = `replies-${m.id}`;
  return (
    <>
    <article class={`msg${compact ? ' compact' : ''}`} onMouseLeave={() => setPicker(false)}>
      <div class="msg-side">{compact ? <time>{fmtTime(m.ts)}</time> : <Avatar user={user} />}</div>
      <div class="msg-main">
        {!compact && (
          <div class="msg-head">
            <b>{user?.name}</b>
            <time>{fmtTime(m.ts)}</time>
          </div>
        )}
        {m.deleted ? (
          <p class="muted">このメッセージは削除されました</p>
        ) : editing ? (
          <Editor m={m} done={() => setEditing(false)} />
        ) : (
          m.text && (
            <div class="msg-text">
              <Markdown text={m.text} mentions={m.mentions} />
              {m.editedAt && <small class="muted">（編集済み）</small>}
            </div>
          )
        )}
        {m.files.map((f) => <FileCard key={f.id} file={f} />)}
        {m.docId && <DocCard id={m.docId} />}
        {m.roulette && <Roulette m={m} />}
        {Object.keys(m.reactions).length > 0 && (
          <div class="reactions">
            {Object.entries(m.reactions).map(([emoji, ids]) => (
              <button key={emoji} class={ids.includes(S.me) ? 'on' : ''} onClick={() => react(emoji)} title={ids.map((id) => S.users[id]?.name).join('、')}>
                {emoji} {ids.length}
              </button>
            ))}
          </div>
        )}
        {m.thread && !inThread && (
          <button class={`thread-link${open ? ' open' : ''}`} aria-expanded={open} aria-controls={open ? repliesId : undefined} title={open ? 'スレッドを折りたたむ' : 'スレッドを開く'} onClick={() => toggleThread(m.id, m.channelId)}>
            <Icon name="chevron" size={16} />
            <Avatars ids={m.thread.users} size={20} />
            <b>{m.thread.count}件の返信</b>
            <small>最終 {fmtTime(m.thread.lastTs)}</small>
          </button>
        )}
      </div>
      {!m.deleted && !editing && (
        <div class={`msg-tools${picker ? ' open' : ''}`}>
          {picker ? (
            QUICK.map((e) => <button key={e} onClick={() => react(e)} aria-label={`${e} でリアクション`}>{e}</button>)
          ) : (
            <>
              <button onClick={() => setPicker(true)} title="リアクション" aria-label="リアクション"><Icon name="react" size={16} /></button>
              {!inThread && <button onClick={() => openThread(m.id)} title="スレッドで返信" aria-label="スレッドで返信"><Icon name="thread" size={16} /></button>}
              {mine && m.text && <button onClick={() => setEditing(true)} title="編集" aria-label="編集"><Icon name="edit" size={16} /></button>}
              {mine && <button onClick={remove} title="削除" aria-label="削除"><Icon name="trash" size={16} /></button>}
            </>
          )}
        </div>
      )}
    </article>
    {open && (
      <div class="thread-replies" id={repliesId}>
        {S.threads[m.id]?.map((r) => <Message key={r.id} m={r} inThread />)}
        {!m.deleted && <button class="tool" onClick={() => openThread(m.id)}><Icon name="thread" size={16} /> スレッドに返信</button>}
      </div>
    )}
    </>
  );
}

export function MessageList({ list, channelId, parentId, hasMore, empty, children }) {
  const ref = useRef();
  const state = useRef({ stick: true, height: 0, first: null });
  const uploads = Object.values(S.uploads).filter((u) => u.channelId === channelId && (u.parentId || null) === (parentId || null));

  // 最下部を見ているときだけ追従し、過去ログの読み込みでは表示位置を保つ
  useLayoutEffect(() => {
    const el = ref.current;
    const s = state.current;
    const first = list?.[0]?.id;
    if (s.stick) el.scrollTop = el.scrollHeight;
    else if (s.first && first !== s.first) el.scrollTop += el.scrollHeight - s.height;
    s.first = first;
    s.height = el.scrollHeight;
  });
  useEffect(() => {
    const el = ref.current;
    const obs = new ResizeObserver(() => {
      if (state.current.stick) el.scrollTop = el.scrollHeight;
    });
    obs.observe(el);
    obs.observe(el.firstElementChild);
    return () => obs.disconnect();
  }, []);
  const onScroll = () => {
    const el = ref.current;
    state.current.stick = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
    if (hasMore && el.scrollTop < 120) loadOlder(channelId);
  };

  return (
    <div
      class="messages"
      ref={ref}
      onScroll={onScroll}
      // スレッドの開閉では最下部へ飛ばさず、押した場所を見せ続ける
      onClickCapture={(e) => e.target.closest('.thread-link') && (state.current.stick = false)}
    >
      <div class="messages-in">
        {children}
        {list?.length === 0 && !uploads.length && empty}
        {list?.map((m, i) => {
          const prev = list[i - 1];
          const newDay = !parentId && (!prev || fmtDay(prev.ts) !== fmtDay(m.ts));
          const compact = !newDay && prev && prev.userId === m.userId && m.ts - prev.ts < 300000 && !prev.thread && !prev.deleted;
          return (
            <div key={m.id}>
              {newDay && <div class="day"><span>{fmtDay(m.ts)}</span></div>}
              <Message m={m} compact={compact} inThread={!!parentId} />
            </div>
          );
        })}
        {uploads.map((u) => {
          const pct = u.total ? Math.round((u.loaded / u.total) * 100) : 0;
          return (
            <div class="upload" key={u.id}>
              <Avatar user={S.users[u.userId]} />
              <div>
                <span><b>{S.users[u.userId]?.name}</b> が <b>{u.name}</b> を共有中… {pct}%</span>
                <progress max="100" value={pct} />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

const drafts = new Map();

export function Composer({ channelId, parentId, placeholder }) {
  const key = parentId || channelId;
  const [text, setTextRaw] = useState(drafts.get(key) || '');
  const [pick, setPick] = useState(null); // メンション候補 { from, items, index }
  const [busy, setBusy] = useState(false);
  const area = useRef();
  const file = useRef();
  const lastTyping = useRef(0);
  const setText = (v) => {
    drafts.set(key, v);
    setTextRaw(v);
  };
  useLayoutEffect(() => {
    const el = area.current;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [text]);
  useEffect(() => area.current.focus(), []);

  const onInput = (e) => {
    const v = e.target.value;
    setText(v);
    if (v && Date.now() - lastTyping.current > 2000) {
      lastTyping.current = Date.now();
      emit('typing', { channelId, parentId });
    }
    const pos = e.target.selectionStart;
    const at = v.lastIndexOf('@', pos - 1);
    const q = at >= 0 ? v.slice(at + 1, pos) : null;
    if (q === null || q.includes('\n') || countChars(q) > NAME_MAX) return setPick(null);
    const items = Object.values(S.users).filter((u) => u.id !== S.me && u.name.toLowerCase().includes(q.toLowerCase())).slice(0, 6);
    setPick(items.length ? { from: at, items, index: 0 } : null);
  };
  const choose = (u) => {
    const pos = area.current.selectionStart;
    setText(`${text.slice(0, pick.from)}@${u.name} ${text.slice(pos)}`);
    setPick(null);
    area.current.focus();
  };

  const submit = async () => {
    const t = text.trim();
    if (!t || busy) return;
    const cmd = /^\/(doc|focus|pick)(?:\s+([\s\S]*))?$/.exec(t);
    setBusy(true);
    let ok;
    if (cmd?.[1] === 'doc') ok = await createDoc(cmd[2], channelId, parentId);
    else if (cmd?.[1] === 'pick') {
      // 「/pick ランチ: カレー, 寿司」なら自由な候補、コロンがなければ参加中のメンバーから選ぶ
      const [title, ...rest] = (cmd[2] || '').split(/[:：]/);
      const options = rest.length ? rest.join(':').split(/[,、，\n]/) : undefined;
      ok = (await call('roulette', { channelId, parentId, title, options })) !== undefined;
    } else if (cmd) {
      const m = /^(\d+)?\s*(.*)$/.exec(cmd[2] || '');
      ok = await setFlow({ mode: 'focus', minutes: m?.[1] || 0, topic: m?.[2] || '' });
    } else {
      try {
        await request('send', { channelId, parentId, text: t });
        ok = true;
      } catch (e) {
        toast({ title: '送信できませんでした', text: `${e.message}（入力内容は残っています）`, error: true });
      }
    }
    setBusy(false);
    if (ok) {
      // 送信中に打ち足された分は消さない
      const now = area.current?.value ?? text;
      setText(now === text ? '' : now);
      area.current?.focus();
    }
  };

  const onKeyDown = (e) => {
    if (isIme(e)) return;
    if (pick) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const d = e.key === 'ArrowDown' ? 1 : -1;
        return setPick({ ...pick, index: (pick.index + d + pick.items.length) % pick.items.length });
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        return choose(pick.items[pick.index]);
      }
      if (e.key === 'Escape') return setPick(null);
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  };

  const typers = Object.values(S.typing)
    .filter((t) => t.channelId === channelId && (t.parentId || null) === (parentId || null))
    .map((t) => S.users[t.userId]?.name);

  return (
    <div class="composer">
      {pick && (
        <ul class="pick">
          {pick.items.map((u, i) => (
            <li key={u.id}>
              <button class={i === pick.index ? 'on' : ''} onPointerDown={(e) => (e.preventDefault(), choose(u))}>
                <Avatar user={u} size={24} dot /> {u.name}
              </button>
            </li>
          ))}
        </ul>
      )}
      {!pick && /^\/\w*$/.test(text) && (
        <div class="pick hint">
          <p><code>/doc タイトル</code> 共同編集ドキュメントを作成</p>
          <p><code>/pick 議事録係</code> 参加中のメンバーからルーレットで選ぶ</p>
          <p><code>/pick ランチ: カレー, 寿司</code> 好きな候補でルーレット</p>
          <p><code>/focus 60 提案書</code> 60分の集中モード（通知オフ）</p>
        </div>
      )}
      <div class="composer-box">
        <textarea
          ref={area}
          rows={1}
          value={text}
          placeholder={placeholder}
          aria-label={placeholder}
          onInput={onInput}
          onKeyDown={onKeyDown}
          onBlur={() => setPick(null)}
          onPaste={(e) => {
            if (!e.clipboardData.files.length) return;
            e.preventDefault();
            uploadFiles(e.clipboardData.files, channelId, parentId);
          }}
        />
        <div class="composer-bar">
          <button class="tool" onClick={() => file.current.click()}><Icon name="clip" size={16} /> ファイル</button>
          <button class="tool" onClick={() => createDoc('', channelId, parentId)}><Icon name="doc" size={16} /> ドキュメント</button>
          <button class="tool" onClick={() => set({ modal: { type: 'roulette', channelId, parentId } })}><Icon name="dice" size={16} /> ルーレット</button>
          <span class="grow" />
          {!parentId && <CheerButton channelId={channelId} />}
          <button class="btn primary small" disabled={!text.trim() || !S.connected || busy} onClick={submit}>送信</button>
        </div>
        <input
          ref={file}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            uploadFiles([...e.target.files], channelId, parentId);
            e.target.value = '';
          }}
        />
      </div>
      <div class="typing" aria-live="polite">
        {typers.length > 0 ? `${typers.slice(0, 3).join('、')} が入力中…` : <span class="hint-line">Enter で送信・Shift+Enter で改行・Markdown 対応</span>}
      </div>
    </div>
  );
}

/** ドラッグ＆ドロップ受付。子要素をまたいでもちらつかないよう深さを数える */
export function DropZone({ channelId, parentId, label, class: cls, children }) {
  const [over, setOver] = useState(false);
  const depth = useRef(0);
  const has = (e) => e.dataTransfer?.types.includes('Files');
  return (
    <div
      class={`drop ${cls || ''}`}
      onDragEnter={(e) => has(e) && (e.preventDefault(), depth.current++, setOver(true))}
      onDragOver={(e) => has(e) && e.preventDefault()}
      onDragLeave={(e) => has(e) && --depth.current <= 0 && ((depth.current = 0), setOver(false))}
      onDrop={(e) => {
        if (!has(e)) return;
        e.preventDefault();
        depth.current = 0;
        setOver(false);
        uploadFiles([...e.dataTransfer.files], channelId, parentId);
      }}
    >
      {children}
      {over && <div class="drop-over"><div><Icon name="inbox" size={44} /><br />ドロップして{label}に共有</div></div>}
    </div>
  );
}

export function ThreadPanel({ id, channelId }) {
  const root = S.messages[channelId]?.list.find((m) => m.id === id);
  const list = S.threads[id];
  return (
    <DropZone channelId={channelId} parentId={id} label="スレッド" class="panel">
      <header class="bar">
        <h2>スレッド</h2>
        <span class="grow" />
        <button class="icon" onClick={() => set({ panel: null })} aria-label="スレッドを閉じる"><Icon name="close" /></button>
      </header>
      <MessageList list={list} channelId={channelId} parentId={id}>
        {root && <div class="thread-root"><Message m={root} inThread /></div>}
      </MessageList>
      {root?.deleted ? <p class="muted pad">元のメッセージが削除されたため、返信できません。</p> : <Composer key={id} channelId={channelId} parentId={id} placeholder="スレッドに返信" />}
    </DropZone>
  );
}
