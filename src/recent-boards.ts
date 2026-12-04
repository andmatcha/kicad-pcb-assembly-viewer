export type RecentBoard = { hash: string; filename: string; openedAt: number; order: number };
type StoredBoard = RecentBoard & { file: File };

const STORE = 'boards';
const LIMIT = 5;

function openHistory(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('pcb-assembly-viewer-recent', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'hash' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function read<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function listRecentBoards(): Promise<RecentBoard[]> {
  const database = await openHistory();
  try {
    const records: StoredBoard[] = await read(database.transaction(STORE).objectStore(STORE).getAll());
    return records.sort((a, b) => b.order - a.order).map(({ hash, filename, openedAt, order }) =>
      ({ hash, filename, openedAt, order }));
  } finally {
    database.close();
  }
}

export async function readRecentBoard(hash: string): Promise<File | undefined> {
  const database = await openHistory();
  try {
    const record: StoredBoard | undefined = await read(database.transaction(STORE).objectStore(STORE).get(hash));
    return record?.file;
  } finally {
    database.close();
  }
}

export async function rememberBoard(hash: string, file: File): Promise<void> {
  const database = await openHistory();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE, 'readwrite');
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
      const store = transaction.objectStore(STORE);
      const request = store.getAll();
      request.onsuccess = () => {
        const recent = (request.result as StoredBoard[]).sort((a, b) => b.order - a.order);
        const order = (recent[0]?.order ?? 0) + 1;
        const older = recent.filter((record) => record.hash !== hash).slice(LIMIT - 1);
        for (const record of older) store.delete(record.hash);
        store.put({ hash, file, filename: file.name, openedAt: Date.now(), order } satisfies StoredBoard);
      };
    });
  } finally {
    database.close();
  }
}
