import { useEffect, useReducer, useRef } from 'react';
import type { Part } from './board.ts';

const EMPTY_CHECKED: ReadonlySet<string> = new Set();

type Change = { checked: boolean };
type Progress = {
  status: 'idle' | 'loading' | 'ready' | 'error';
  checked: Set<string>;
  pending: Map<string, Change>;
  resetPending: boolean;
  saving: boolean;
  saveFailed: boolean;
};

export function summarize(parts: Part[], checked: ReadonlySet<string>) {
  let total = 0;
  let count = 0;
  for (const part of parts) {
    if (part.dnp) continue;
    total++;
    if (checked.has(part.id)) count++;
  }
  const percent = total ? (Math.floor(count * 1000 / total) / 10) + '%' : '割合 —';
  return { total, count, percent };
}

export function useProgress(hash: string | undefined) {
  const records = useRef(new Map<string, Progress>());
  const [, redraw] = useReducer((revision: number) => revision + 1, 0);

  async function load(boardHash: string) {
    let entry = records.current.get(boardHash);
    if (entry?.status === 'loading' || entry?.status === 'ready') return;
    if (!entry) {
      entry = { status: 'idle', checked: new Set(), pending: new Map(), resetPending: false, saving: false, saveFailed: false };
      records.current.set(boardHash, entry);
    }
    entry.status = 'loading';
    redraw();
    try {
      const result = await fetch('/api/progress/' + boardHash);
      if (!result.ok) throw new Error();
      const { checked } = await result.json();
      if (!Array.isArray(checked) || !checked.every((id) => typeof id === 'string')) throw new Error();
      entry.checked = new Set(checked);
      entry.status = 'ready';
    } catch {
      entry.status = 'error';
    } finally {
      redraw();
    }
  }

  async function save(boardHash: string, entry: Progress) {
    if (entry.saving || (!entry.resetPending && entry.pending.size === 0)) return;
    entry.saving = true;
    entry.saveFailed = false;
    redraw();
    try {
      const url = '/api/progress/' + boardHash;
      while (entry.resetPending || entry.pending.size) {
        if (entry.resetPending) {
          const result = await fetch(url, { method: 'DELETE' });
          if (!result.ok) throw new Error();
          entry.resetPending = false;
          continue;
        }
        const [footprintId, change] = entry.pending.entries().next().value!;
        const result = await fetch(url, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ footprintId, checked: change.checked }),
        });
        if (!result.ok && !entry.resetPending) throw new Error();
        if (entry.pending.get(footprintId) === change) entry.pending.delete(footprintId);
      }
    } catch {
      entry.saveFailed = true;
    } finally {
      entry.saving = false;
      redraw();
    }
  }

  useEffect(() => { if (hash) void load(hash); }, [hash]);
  const hasPending = Array.from(records.current.values()).some((entry) => entry.resetPending || entry.pending.size > 0);
  useEffect(() => {
    if (!hasPending) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [hasPending]);

  const entry = hash ? records.current.get(hash) : undefined;
  const failedBoards = Array.from(records.current.entries()).filter(([, record]) => record.saveFailed);
  function toggle(part: Part, checked: boolean) {
    if (!hash || !entry || entry.status !== 'ready' || part.dnp) return;
    entry.checked = new Set(entry.checked);
    if (checked) entry.checked.add(part.id);
    else entry.checked.delete(part.id);
    entry.pending.set(part.id, { checked });
    redraw();
    if (!entry.saveFailed) void save(hash, entry);
  }
  function reset() {
    if (!hash || !entry || entry.status !== 'ready' || entry.checked.size === 0) return;
    entry.checked = new Set();
    entry.pending.clear();
    entry.resetPending = true;
    redraw();
    void save(hash, entry);
  }
  return {
    checked: entry?.checked ?? EMPTY_CHECKED,
    status: entry?.status ?? 'idle',
    saving: Array.from(records.current.values()).some((record) => record.saving),
    saveFailed: failedBoards.length > 0,
    toggle,
    reset,
    retryLoad: () => { if (hash) void load(hash); },
    retrySave: () => { for (const [boardHash, record] of failedBoards) void save(boardHash, record); },
  };
}
