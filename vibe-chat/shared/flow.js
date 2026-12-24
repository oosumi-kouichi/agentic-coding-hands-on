// 拡張ステータス「フロー」の定義（サーバーとクライアントで共有）
export const FLOW_MODES = {
  focus: { emoji: '🎯', name: '集中モード', hint: '何に集中する？（任意）', label: (t) => (t ? `${t}に集中中` : '集中モード'), mute: true },
  brainstorm: { emoji: '💡', name: 'ブレスト', hint: '例: 新機能のネーミング', label: (t) => (t ? `${t}についてブレスト中` : 'ブレスト中') },
  writing: { emoji: '📝', name: '資料作成', hint: '例: 提案書', label: (t) => (t ? `資料「${t}」作成中` : '資料作成中') },
  review: { emoji: '🔍', name: 'レビュー', hint: '例: API 設計', label: (t) => (t ? `${t}をレビュー中` : 'レビュー中') },
  meeting: { emoji: '🎧', name: '会議', hint: '例: 週次定例', label: (t) => (t ? `${t}に参加中` : '会議中') },
  help: { emoji: '🙋', name: '相談歓迎', hint: '例: CSS のこと', label: (t) => (t ? `${t}の相談歓迎` : '相談歓迎') },
  break: { emoji: '☕', name: '休憩', hint: '例: 散歩', label: (t) => (t ? `休憩中（${t}）` : '休憩中') },
};

export const flowLabel = (flow) => FLOW_MODES[flow.mode].label(flow.topic);

/** 盛り上げ連打で使える絵文字 */
export const CHEERS = ['🎉', '👏', '🔥', '😂', '❤️', '🚀'];
