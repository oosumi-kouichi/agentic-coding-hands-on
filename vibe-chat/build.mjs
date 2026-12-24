import fs from 'node:fs';
import { build } from 'esbuild';

await build({
  entryPoints: ['client/src/main.jsx'],
  bundle: true,
  minify: true,
  format: 'esm',
  target: 'es2022',
  jsx: 'automatic',
  jsxImportSource: 'preact',
  outdir: 'dist',
  assetNames: 'fonts/[name]-[hash]',
  loader: { '.woff2': 'file', '.woff': 'empty' }, // 全対応ブラウザが woff2 を読める
  logLevel: 'warning',
});
fs.copyFileSync('client/index.html', 'dist/index.html');
