// JSON ファイルに永続化するシンプルなストア
import fs from 'node:fs';
import path from 'node:path';

const emptyDb = () => ({
  users: {},
  channels: {
    general: { id: 'general', type: 'public', name: '全体', topic: 'チーム全員の広場', members: [], createdAt: 0 },
    random: { id: 'random', type: 'public', name: '雑談', topic: 'ゆるい話はこちら', members: [], createdAt: 0 },
  },
  messages: {}, // channelId -> Message[]（スレッド返信は parentId を持つ）
  files: {},
  docs: {},
  docStates: {}, // docId -> Yjs の状態（base64）
  reads: {}, // userId -> { channelId: ts }
  flowLog: [],
});

export class Store {
  constructor(dir) {
    this.dir = dir;
    this.uploadDir = path.join(dir, 'uploads');
    this.file = path.join(dir, 'db.json');
    this.beforeFlush = () => {};
    this.timer = null;
    this.lastTs = 0;
    fs.mkdirSync(this.uploadDir, { recursive: true });
    // 壊れたファイルを空データで上書きしないよう、パース失敗時はそのまま起動を失敗させる
    this.db = fs.existsSync(this.file)
      ? { ...emptyDb(), ...JSON.parse(fs.readFileSync(this.file, 'utf8')) }
      : emptyDb();
    for (const list of Object.values(this.db.messages)) {
      for (const m of list) this.lastTs = Math.max(this.lastTs, m.ts);
    }
  }

  /** 既読判定に使うため、必ず単調増加するタイムスタンプを返す */
  now() {
    this.lastTs = Math.max(Date.now(), this.lastTs + 1);
    return this.lastTs;
  }

  save() {
    this.timer ??= setTimeout(() => {
      try {
        this.flush();
      } catch (e) {
        console.error('データの保存に失敗しました:', e);
      }
    }, 500);
  }

  flush() {
    clearTimeout(this.timer);
    this.timer = null;
    this.beforeFlush();
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.db));
    fs.renameSync(tmp, this.file);
  }
}
