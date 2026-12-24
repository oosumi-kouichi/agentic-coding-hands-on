// ライト / ダークの切り替え。未選択なら OS の設定に従う
const system = matchMedia('(prefers-color-scheme: dark)');
const saved = () => localStorage.getItem('vibe:theme');
export const isDark = () => document.documentElement.dataset.theme === 'dark';
const apply = () => (document.documentElement.dataset.theme = saved() || (system.matches ? 'dark' : 'light'));
export function toggleTheme() {
  localStorage.setItem('vibe:theme', isDark() ? 'light' : 'dark');
  apply();
}
system.addEventListener('change', apply);
apply();
