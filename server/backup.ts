import { link, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { databasePath } from './database.ts';

const [, , output] = process.argv;
if (!output) throw new Error('npm run backup -- 保存先.sqlite の形式で保存先を指定してください。');
const destination = resolve(output);
const database = new DatabaseSync(databasePath(), { readOnly: true });
try {
  const temporary = await mkdtemp(join(dirname(destination), '.pcb-backup-'));
  try {
    const snapshot = join(temporary, 'progress.sqlite');
    await backup(database, snapshot);
    await link(snapshot, destination);
    console.log('バックアップを保存しました。 ' + destination);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
} finally {
  database.close();
}
