import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.env.PORT) || 3000;
const { server, close } = createApp(process.env.DATA_DIR || path.join(root, 'data'));

server.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `ポート ${port} は使用中です。PORT=3001 npm start のように変更できます。` : e);
  process.exit(1);
});
server.listen(port, () => {
  const { CODESPACE_NAME: name, GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN: domain } = process.env;
  console.log('\n  ✨ Vibe Chat が起動しました\n');
  if (name && domain) console.log(`  ブラウザで開く: https://${name}-${port}.${domain}`);
  console.log(`  ローカル:       http://localhost:${port}\n`);
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, async () => {
    await close();
    process.exit(0);
  });
}
