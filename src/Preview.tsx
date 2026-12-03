import { useEffect, useRef } from 'react';
import type { Dispatch, PointerEvent, SetStateAction } from 'react';
import type { Board, Part, Side } from './board.ts';
import type { Bounds, Point } from './geometry.ts';
import { BoardDrawing } from './BoardDrawing.tsx';

const DEFAULT_VIEW: Bounds = { x: 0, y: 0, width: 100, height: 75 };

export function fittedView(board?: Board): Bounds {
  if (!board?.bounds) return DEFAULT_VIEW;
  const { x, y, width, height } = board.bounds;
  const margin = Math.max(1.5, Math.max(width, height) * 0.07);
  return { x: x - margin, y: y - margin, width: width + margin * 2, height: height + margin * 2 };
}

export function reflectedView(view: Bounds, axis: number): Bounds {
  return { ...view, x: 2 * axis - view.x - view.width };
}

export function revealPart(view: Bounds, part: Part, side: Side, axis: number): Bounds {
  if (!part.bounds || !part.position) return view;
  const bounds = side === 'back' ? reflectedView(part.bounds, axis) : part.bounds;
  if (bounds.x >= view.x && bounds.x + bounds.width <= view.x + view.width &&
      bounds.y >= view.y && bounds.y + bounds.height <= view.y + view.height) return view;
  return { ...view, x: bounds.x + (bounds.width - view.width) / 2, y: bounds.y + (bounds.height - view.height) / 2 };
}

type Props = {
  board: Board; side: Side; axis: number; selected?: Part; view: Bounds;
  setView: Dispatch<SetStateAction<Bounds>>; onSelect: (id: string) => void;
};

export function Preview({ board, side, axis, selected, view, setView, onSelect }: Props) {
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<{ id: number; start: Point; original: Bounds; scale: number; moved: boolean; hit?: string }>(null);
  const base = fittedView(board);

  function boardPoint(x: number, y: number): Point | undefined {
    const matrix = svg.current?.getScreenCTM();
    return matrix ? new DOMPoint(x, y).matrixTransform(matrix.inverse()) : undefined;
  }

  useEffect(() => {
    const element = svg.current;
    function zoom(event: WheelEvent) {
      const point = boardPoint(event.clientX, event.clientY);
      if (!point) return;
      event.preventDefault();
      const direction = Math.sign(event.deltaY);
      setView((current) => {
        const width = Math.min(base.width * 4, Math.max(base.width / 70, current.width * (direction < 0 ? 0.86 : 1 / 0.86)));
        const ratio = width / current.width;
        return {
          x: point.x - (point.x - current.x) * ratio, y: point.y - (point.y - current.y) * ratio,
          width, height: current.height * ratio,
        };
      });
    }
    element?.addEventListener('wheel', zoom, { passive: false });
    return () => element?.removeEventListener('wheel', zoom);
  }, [base.width, setView]);

  function begin(event: PointerEvent<SVGSVGElement>) {
    const scale = event.currentTarget.getScreenCTM()?.a;
    if (!scale || event.button !== 0 || !event.isPrimary) return;
    const hit = (event.target as Element).closest<SVGGElement>('[data-part-id]')?.dataset.partId;
    drag.current = { id: event.pointerId, start: { x: event.clientX, y: event.clientY }, scale, original: view, moved: false, hit };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function move(event: PointerEvent<SVGSVGElement>) {
    const state = drag.current;
    if (!state || state.id !== event.pointerId) return;
    const x = event.clientX - state.start.x;
    const y = event.clientY - state.start.y;
    state.moved ||= Math.hypot(x, y) >= 4;
    if (state.moved) setView({ ...state.original, x: state.original.x - x / state.scale, y: state.original.y - y / state.scale });
  }

  function end(event: PointerEvent<SVGSVGElement>) {
    const state = drag.current;
    drag.current = null;
    if (state?.id === event.pointerId && !state.moved && state.hit) onSelect(state.hit);
  }

  const selection = selected?.bounds && selected.side === side
    ? (side === 'back' ? reflectedView(selected.bounds, axis) : selected.bounds) : undefined;

  return <svg ref={svg} className="board-svg" aria-label={side === 'front' ? '表面の基板プレビュー' : '裏面の基板プレビュー'}
    viewBox={`${view.x} ${view.y} ${view.width} ${view.height}`}
    onPointerDown={begin} onPointerMove={move} onPointerUp={end}
    onPointerCancel={() => { drag.current = null; }} onLostPointerCapture={() => { drag.current = null; }}>
    <BoardDrawing board={board} side={side} axis={axis} />
    {selection && <rect className="highlight" x={selection.x - 0.5} y={selection.y - 0.5}
      width={selection.width + 1} height={selection.height + 1} rx={0.25} />}
  </svg>;
}
