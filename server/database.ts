import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

export function appDataDirectory(): string {
  const home = homedir();
  const root = process.platform === 'darwin' ? join(home, 'Library', 'Application Support')
    : process.platform === 'win32' ? (process.env.LOCALAPPDATA || join(home, 'AppData', 'Local'))
    : (process.env.XDG_DATA_HOME || join(home, '.local', 'share'));
  return join(root, 'kicad-pcb-assembly-viewer');
}

export function databasePath(): string {
  return process.env.PCB_PROGRESS_DB || join(appDataDirectory(), 'progress.sqlite');
}

export function openProgress(path: string) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const database = new DatabaseSync(path, { timeout: 1000 });
  try {
    const version = database.prepare('PRAGMA user_version').get()?.user_version;
    if (version === 0) {
      database.exec(`
        BEGIN IMMEDIATE;
        CREATE TABLE IF NOT EXISTS progress (
          board_hash TEXT NOT NULL,
          footprint_id TEXT NOT NULL,
          PRIMARY KEY (board_hash, footprint_id)
        ) STRICT, WITHOUT ROWID;
        PRAGMA user_version = 1;
        COMMIT;
      `);
    } else if (version !== 1) {
      throw new Error('進捗 DB のバージョンに対応していません。');
    }
    const read = database.prepare('SELECT footprint_id FROM progress WHERE board_hash = ? ORDER BY footprint_id');
    const mark = database.prepare('INSERT OR IGNORE INTO progress (board_hash, footprint_id) VALUES (?, ?)');
    const unmark = database.prepare('DELETE FROM progress WHERE board_hash = ? AND footprint_id = ?');
    const clear = database.prepare('DELETE FROM progress WHERE board_hash = ?');
    return {
      list: (hash: string): string[] => read.all(hash).map(({ footprint_id }) => String(footprint_id)),
      set: (hash: string, footprintId: string, checked: boolean) => {
        (checked ? mark : unmark).run(hash, footprintId);
      },
      reset: (hash: string) => { clear.run(hash); },
      close: () => database.close(),
    };
  } catch (error) {
    database.close();
    throw error;
  }
}
