import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.ts';
import { databasePath, openProgress } from './database.ts';

const host = '127.0.0.1';
const port = Number(process.env.PCB_PORT ?? 4173);
const assets = fileURLToPath(new URL('../dist', import.meta.url));

if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('PCB_PORT は 1024〜65535 を指定してください。');
if (!existsSync(join(assets, 'index.html'))) throw new Error('最初に npm run build を実行してください。');

const path = databasePath();
const progress = openProgress(path);
const server = createApp(progress, assets).listen(port, host, () => {
  console.log(`基板実装ビューア http://${host}:${port}`);
  console.log(`進捗 DB ${path}`);
});
server.on('error', (error) => {
  progress.close();
  console.error(error);
  process.exitCode = 1;
});
function stop() {
  server.close(() => progress.close());
}
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
