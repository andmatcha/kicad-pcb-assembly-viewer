import { MAX_FILE_BYTES, parseBoard } from './board.ts';
import type { Board } from './board.ts';

export type BoardResult = { board: Board; file: File; error?: never } | { board?: never; error: string };

self.addEventListener('message', async ({ data }: MessageEvent<File>) => {
  try {
    if (!data.name.toLowerCase().endsWith('.kicad_pcb')) throw new Error('.kicad_pcb ファイルを選択してください。');
    if (data.size > MAX_FILE_BYTES) throw new Error('ファイルの容量が 20 MiB を超えています。');
    const bytes = await data.arrayBuffer();
    const hashBytes = await crypto.subtle.digest('SHA-256', bytes);
    const hash = Array.from(new Uint8Array(hashBytes), (byte) => byte.toString(16).padStart(2, '0')).join('');
    let source: string;
    try {
      source = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      throw new Error('基板ファイルを UTF-8 として読み込めません。KiCad で保存し直してください。');
    }
    const board = parseBoard(source, hash, data.name);
    const file = new File([bytes], data.name);
    self.postMessage({ board, file } satisfies BoardResult);
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : 'ファイルを読み込めませんでした。' } satisfies BoardResult);
  }
});
