// ユーザー名とメンションのルール（画面とサーバーで同じ数え方・同じ判定を使う）
export const NAME_MAX = 20;
/** グループ DM の最大人数（自分を含む） */
export const DM_MAX = 3;
const RAW_MAX = 500; // 1 文字に結合文字を際限なく重ねた巨大な名前を防ぐ

const segmenter = new Intl.Segmenter('ja', { granularity: 'grapheme' });
/** 見た目の文字数。👨‍👩‍👧 や「が」（か＋濁点）も 1 文字と数える */
export const countChars = (s) => [...segmenter.segment(s)].length;

/** 表記ゆれをそろえる。同じ見た目の「が」が別の名前にならないよう NFC にする */
export const cleanName = (v) => (typeof v === 'string' ? v.normalize('NFC').trim().replace(/\s+/g, ' ') : '');

/** 問題があればエラーメッセージ、なければ null */
export function nameError(name) {
  if (!name) return '名前を入力してください';
  if (name.length > RAW_MAX || countChars(name) > NAME_MAX) return `名前は${NAME_MAX}文字までです`;
  return null;
}

/** 「@田中太郎」を「@田中」と誤認しないよう、長い名前から順に照合する */
export function mentionPattern(names) {
  const sorted = [...names].sort((a, b) => b.length - a.length);
  return new RegExp(`@(${sorted.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'g');
}
