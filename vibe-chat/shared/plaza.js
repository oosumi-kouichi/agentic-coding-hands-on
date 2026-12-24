// 「広場」の地形。座標は広場全体に対する %（サーバーとクライアントで共有）
export const ZONES = {
  focus: { name: '集中の森', prop: '🌲', x: 14, y: 25, rx: 11.5, ry: 20 },
  brainstorm: { name: 'ひらめきの丘', prop: '🎈', x: 38, y: 25, rx: 11.5, ry: 20 },
  writing: { name: '書きもの工房', prop: '✏️', x: 62, y: 25, rx: 11.5, ry: 20 },
  review: { name: 'じっくり観測所', prop: '🔭', x: 86, y: 25, rx: 11.5, ry: 20 },
  meeting: { name: '会議のテント', prop: '⛺', x: 19, y: 76, rx: 14, ry: 19 },
  help: { name: '相談ベンチ', prop: '🪑', x: 50, y: 76, rx: 14, ry: 19 },
  break: { name: '焚き火カフェ', prop: '🔥', x: 81, y: 76, rx: 14, ry: 19 },
};

export const zoneAt = ({ x, y }) =>
  Object.keys(ZONES).find((k) => ((x - ZONES[k].x) / ZONES[k].rx) ** 2 + ((y - ZONES[k].y) / ZONES[k].ry) ** 2 <= 1) || null;

/** フローに合った立ち位置。人ごとに少しずらして重なりを避ける */
export function homeSpot(mode, userId) {
  let h = 7;
  for (const c of userId) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const a = ((h % 360) * Math.PI) / 180;
  if (!mode) return { x: 12 + (h % 77), y: 50 + ((h >> 8) % 5) - 2 };
  const z = ZONES[mode];
  return { x: z.x + Math.cos(a) * z.rx * 0.55, y: z.y + 4 + Math.sin(a) * z.ry * 0.4 };
}
