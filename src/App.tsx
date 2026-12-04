import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { samePartType } from './board.ts';
import type { Board, Part, Side } from './board.ts';
import type { BoardResult } from './board-worker.ts';
import { DIGIKEY_PRODUCT_PATH } from './digikey.ts';
import { summarize, useProgress } from './progress.ts';
import { listRecentBoards, readRecentBoard, rememberBoard } from './recent-boards.ts';
import type { RecentBoard } from './recent-boards.ts';
import { Preview, fittedView, reflectedView, revealPart } from './Preview.tsx';

const sideLabels = { front: '表面', back: '裏面' };
const recentDate = new Intl.DateTimeFormat('ja-JP', { dateStyle: 'short', timeStyle: 'medium' });
type InputState = { loading: string } | { error: string } | null;

export function App() {
  const [board, setBoard] = useState<Board>();
  const [inputState, setInputState] = useState<InputState>(null);
  const [recentBoards, setRecentBoards] = useState<RecentBoard[]>([]);
  const [historyError, setHistoryError] = useState('');
  const loadRequest = useRef(0);
  const [side, setSide] = useState<Side>('front');
  const [view, setView] = useState(() => fittedView());
  const [selected, setSelected] = useState<string>();
  const worker = useRef<Worker>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const axis = board?.bounds ? board.bounds.x + board.bounds.width / 2 : 0;
  const selectedPart = board?.parts.find(({ id }) => id === selected);
  const related = useMemo(() => {
    const parts = board && selectedPart
      ? board.parts.filter((part) => part.id !== selectedPart.id && samePartType(selectedPart, part))
      : [];
    return { parts, ids: new Set(parts.map(({ id }) => id)) };
  }, [board, selectedPart]);
  const progress = useProgress(board?.hash);
  const summary = board && summarize(board.parts, progress.checked);
  const loadFailed = progress.status === 'error';
  const storageError = loadFailed || progress.saveFailed;
  let storageMessage = '';
  if (loadFailed && progress.saveFailed) storageMessage = '復元に失敗。未保存の進捗があります。';
  else if (loadFailed) storageMessage = '進捗を復元できませんでした。';
  else if (progress.saveFailed) storageMessage = '未保存の進捗があります。';
  else if (progress.status !== 'ready') storageMessage = '進捗を確認中…';
  else if (progress.saving) storageMessage = '進捗を保存中…';
  const problemCount = board?.parts.filter((part) => !part.side || !part.position).length ?? 0;

  useEffect(() => {
    let active = true;
    void listRecentBoards().then(
      (boards) => { if (active) setRecentBoards(boards); },
      () => { if (active) setHistoryError('最近開いた基板の履歴を読み込めませんでした。'); },
    );
    return () => {
      active = false;
      loadRequest.current++;
      worker.current?.terminate();
    };
  }, []);
  useEffect(() => {
    if (!selected) return;
    list.current?.querySelector(`[data-row-id="${CSS.escape(selected)}"]`)
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [selected]);

  function openFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (file) void openBoard(file.name, () => file);
  }

  async function openBoard(filename: string, readFile: () => File | Promise<File | undefined>) {
    const request = ++loadRequest.current;
    worker.current?.terminate();
    worker.current = null;
    setInputState({ loading: filename });

    try {
      const file = await readFile();
      if (request !== loadRequest.current) return;
      if (!file) {
        setInputState({ error: 'この履歴から基板を開けません。「基板を開く」からファイルを選び直してください。' });
        return;
      }
      const active = new Worker(new URL('./board-worker.ts', import.meta.url), { type: 'module' });
      worker.current = active;
      async function finish(result: BoardResult) {
        if (worker.current !== active) return;
        active.terminate();
        worker.current = null;
        if (!result.board) {
          setInputState({ error: result.error });
          return;
        }

        let error = '';
        try {
          await rememberBoard(result.board.hash, result.file);
        } catch {
          error = 'この基板を最近開いた履歴に保存できませんでした。';
        }
        if (request !== loadRequest.current) return;
        setHistoryError(error);
        setBoard(result.board);
        setInputState(null);
        setSide('front');
        setView(fittedView(result.board));
        setSelected(undefined);
      }

      active.addEventListener('message', ({ data }: MessageEvent<BoardResult>) => { void finish(data); });
      active.addEventListener('error', () => { void finish({ error: '読み込み処理を開始できませんでした。ファイルを選び直してください。' }); });
      active.postMessage(file);
    } catch {
      if (request === loadRequest.current) {
        worker.current?.terminate();
        worker.current = null;
        setInputState({ error: '基板を読み込めませんでした。「基板を開く」からファイルを選び直してください。' });
      }
    }
  }

  function changeSide(next: Side) {
    if (side === next) return;
    setSide(next);
    setSelected(undefined);
    setView((current) => reflectedView(current, axis));
  }

  function selectFromList(part: Part) {
    setSelected(part.id);
    if (!part.side || !part.position) return;
    const targetSide = part.side;
    setSide(targetSide);
    setView((current) => revealPart(side === targetSide ? current : reflectedView(current, axis), part, targetSide, axis));
  }

  return <div className="app">
    <header className="app-header">
      <div className="app-title">
        <h1>基板実装ビューア</h1>
        {board && <span className="filename" title={board.filename}>{board.filename}</span>}
      </div>
      <input ref={input} type="file" accept=".kicad_pcb" aria-label="基板ファイルを選択" hidden onChange={openFile} />
      <button className="open-button" type="button" onClick={() => input.current?.click()}>
        {board ? '別の基板を開く' : '基板を開く'}
      </button>
    </header>

    {inputState && ('loading' in inputState
      ? <div className="notice" role="status">{inputState.loading} を読み込み中…</div>
      : <div className="notice error" role="alert">{inputState.error}</div>)}
    {board && historyError && <div className="notice" role="status">{historyError}</div>}
    {board ? <main className="workspace">
      <section aria-label="プレビュー" className="preview-panel">
        <div className="preview-toolbar">
          <div className="face-switch" role="group" aria-label="表示する面">
            {(['front', 'back'] as const).map((item) =>
              <button key={item} type="button" aria-pressed={side === item} onClick={() => changeSide(item)}>{sideLabels[item]}</button>)}
          </div>
          <button className="fit-button" type="button" onClick={() => setView(fittedView(board))}>全体表示</button>
        </div>
        <div className="board-viewport">
          {board.bounds
            ? <Preview board={board} side={side} axis={axis} selected={selectedPart} related={related.parts} checked={progress.checked}
              view={view} setView={setView} onSelect={setSelected} />
            : <p className="empty">プレビューできる基板要素がありません。</p>}
        </div>
        <div className="preview-footer">
          <span>ドラッグで移動 · スクロールで拡大・縮小</span>
          <span className="completion-legend">実装済み</span>
          {selectedPart && (selectedPart.side && selectedPart.position
            ? <strong>{selectedPart.reference ?? selectedPart.name ?? '部品'} · {sideLabels[selectedPart.side]}</strong>
            : <strong role="status">選択した部品の位置を表示できません</strong>)}
        </div>
        {(!board.outlines.length || board.unsupported > 0 || problemCount > 0) && <p className="preview-warning" role="status">
          {!board.outlines.length && '基板外形を取得できません。 '}
          {board.unsupported > 0 && `未対応の図形 ${board.unsupported} 件を省略しました。 `}
          {problemCount > 0 && `位置または面が不明な部品が ${problemCount} 件あります。`}
        </p>}
      </section>
      <section className="parts-panel" aria-labelledby="parts-title">
        <div className="parts-heading">
          <h2 id="parts-title">部品リスト</h2>
          {progress.status === 'ready' && summary &&
            <output className="progress-count" aria-label="実装進捗">
              <span className="progress-number">{summary.count}</span><span>{' / '}</span><span className="progress-number">{summary.total}</span>
              <span>（</span><span className="progress-percent">{summary.percent}</span><span>）</span>
            </output>}
          <div className="storage-status" role={storageError ? 'alert' : 'status'}>
            {storageMessage && <span>{storageMessage}</span>}
            {storageError && <button type="button" onClick={() => {
              if (loadFailed) progress.retryLoad();
              if (progress.saveFailed) progress.retrySave();
            }}>再試行</button>}
          </div>
          <button className="reset-progress" type="button" disabled={progress.status !== 'ready' || !summary?.count}
            onClick={() => {
              if (window.confirm('表示中の基板の実装済みチェックをすべて外しますか？')) progress.reset();
            }}>チェックをリセット</button>
        </div>
        <div className="list-scroll" ref={list}>
          {board.parts.length ? <table className="parts-table">
            <thead><tr><th scope="col">参照</th><th scope="col">値・フットプリント</th><th scope="col">面</th><th scope="col">実装済み</th></tr></thead>
            <tbody>{board.parts.map((part) => <tr key={part.id} data-row-id={part.id} data-selected={part.id === selected}
              data-related={related.ids.has(part.id) || undefined}
              onClick={() => selectFromList(part)}>
              <th scope="row"><button type="button" className="reference" aria-pressed={part.id === selected}>
                {part.reference || '参照なし'}
              </button></th>
              <td className="description">
                {part.digikeyUrl || part.digikeyPartNumber
                  ? <a className="product-link"
                    href={part.digikeyUrl || DIGIKEY_PRODUCT_PATH + '?partNumber=' + encodeURIComponent(part.digikeyPartNumber!)}
                    target="_blank" rel="noopener noreferrer"
                    title="DigiKey の商品ページを新しいタブで開く" onClick={(event) => event.stopPropagation()}>
                    {part.mpn || part.value || part.digikeyPartNumber || 'DigiKey'} <span aria-hidden="true">↗</span>
                  </a>
                  : <span>{part.value || '—'}</span>}
                {(part.digikeyUrl || part.digikeyPartNumber) && part.mpn && part.value && part.value !== part.mpn
                  && <small>{part.value}</small>}
                <small title={part.name}>{part.name || '—'}</small>
                {part.dnp && <span className="dnp">DNP（実装対象外）</span>}
              </td>
              <td><span className={`side-tag ${part.side ?? ''}`}>{part.side ? sideLabels[part.side] : '不明'}</span></td>
              <td className="check-cell">
                {part.dnp ? <span aria-hidden="true">—</span> : <input type="checkbox"
                  aria-label={`${part.reference ?? part.name ?? '部品'}を実装済みにする`}
                  checked={progress.checked.has(part.id)} disabled={progress.status !== 'ready'}
                  onClick={(event) => event.stopPropagation()}
                  onChange={(event) => progress.toggle(part, event.currentTarget.checked)} />}
              </td>
            </tr>)}</tbody>
          </table> : <p className="empty">この基板にフットプリントはありません。</p>}
        </div>
      </section>
    </main> : <main className="welcome">
      <div className="welcome-message">
        <h2>基板ファイルを開く</h2>
        <p>KiCad 10 の .kicad_pcb ファイルを選択してください。</p>
        {historyError && <p className="history-error" role="status">{historyError}</p>}
        {recentBoards.length > 0 && <section className="recent-boards" aria-labelledby="recent-boards-title">
          <h3 id="recent-boards-title">最近開いた基板</h3>
          <p>前回読み込んだ内容で開きます。</p>
          <ul>
            {recentBoards.map((recent) => <li key={recent.hash}>
              <button type="button" onClick={() => { void openBoard(recent.filename, () => readRecentBoard(recent.hash)); }}>
                <span title={recent.filename}>{recent.filename}</span>
                <time dateTime={new Date(recent.openedAt).toISOString()}>{recentDate.format(recent.openedAt)}</time>
              </button>
            </li>)}
          </ul>
        </section>}
      </div>
    </main>}
  </div>;
}
