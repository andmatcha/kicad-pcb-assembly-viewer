import { memo } from 'react';
import type { Board, Part, Side } from './board.ts';
import { padOnSide } from './board.ts';
import type { Shape } from './geometry.ts';
import { mirrorPoint } from './geometry.ts';

function ShapeView({ shape, back, axis }: { shape: Shape; back: boolean; axis: number }) {
  if (shape.kind === 'text') {
    const center = mirrorPoint(shape.center, axis, back);
    const align = back ? ({ start: 'end', middle: 'middle', end: 'start' } as const)[shape.align] : shape.align;
    let angle = (back ? -shape.angle : shape.angle) % 360;
    if (angle > 180) angle -= 360;
    if (angle < -180) angle += 360;
    if (angle < -90) angle += 180;
    if (angle > 90) angle -= 180;
    return <text x={center.x} y={center.y} transform={`rotate(${angle} ${center.x} ${center.y})`}
      fontSize={shape.size} textAnchor={align} dominantBaseline="central">{shape.text}</text>;
  }
  const transform = back ? `translate(${2 * axis} 0) scale(-1 1)` : undefined;
  if (shape.kind === 'circle') {
    return <circle transform={transform} cx={shape.center.x} cy={shape.center.y} r={shape.radius}
      strokeWidth={Math.max(0.08, shape.stroke)} fill={shape.solid ? 'currentColor' : 'none'} />;
  }
  const points = shape.points.map(({ x, y }) => `${x},${y}`).join(' ');
  const props = { transform, points, strokeWidth: Math.max(0.08, shape.stroke), fill: shape.solid ? 'currentColor' : 'none' };
  return shape.closed ? <polygon {...props} /> : <polyline {...props} />;
}

const Footprint = memo(function Footprint({ part, side, axis }: { part: Part; side: Side; axis: number }) {
  const back = side === 'back';
  const prefix = back ? 'B.' : 'F.';
  const graphics = part.graphics.filter(({ layer }) => layer.startsWith(prefix));
  const pads = part.pads.filter((pad) => padOnSide(pad, side));
  const position = part.position && mirrorPoint(part.position, axis, back);
  const activeSide = side === part.side;
  const backTransform = back ? `translate(${2 * axis} 0) scale(-1 1)` : undefined;
  const bounds = part.bounds;
  // The mechanical pads may be visible on both sides, but only the placement side can own a hit.
  return <g data-part-id={activeSide ? part.id : undefined} className={activeSide ? 'board-part' : 'opposite-part'}>
    {activeSide && bounds && <rect className="part-hit-area" x={bounds.x} y={bounds.y}
      width={bounds.width} height={bounds.height} transform={backTransform} />}
    {activeSide && graphics.map(({ layer, shape }, index) =>
      <g key={index} className={layer.endsWith('SilkS') ? 'silk' : 'body-shape'}>
        <ShapeView shape={shape} back={back} axis={axis} />
      </g>)}
    {pads.map((pad, index) => {
      const transform = `${backTransform ?? ''} translate(${pad.center.x} ${pad.center.y}) rotate(${pad.angle})`;
      return <g transform={transform} key={index}>
        {pad.copper && <rect className="pad" x={-pad.width / 2} y={-pad.height / 2}
          width={pad.width} height={pad.height} rx={pad.radius} />}
        {pad.drill && <rect className="drill" x={pad.drill.offset.x - pad.drill.width / 2}
          y={pad.drill.offset.y - pad.drill.height / 2} width={pad.drill.width} height={pad.drill.height}
          rx={Math.min(pad.drill.width, pad.drill.height) / 2} />}
      </g>;
    })}
    {activeSide && position && !pads.length && !graphics.some(({ shape }) => shape.kind !== 'text')
      && <circle className="part-marker" cx={position.x} cy={position.y} r={0.65} />}
  </g>;
});

export const BoardDrawing = memo(function BoardDrawing({ board, side, axis }: { board: Board; side: Side; axis: number }) {
  const back = side === 'back';
  const silk = back ? 'B.SilkS' : 'F.SilkS';
  return <>
    <g className="outline">{board.outlines.map((shape, index) => <ShapeView key={index} shape={shape} back={back} axis={axis} />)}</g>
    <g className="silk">{board.silk.filter(({ layer }) => layer === silk).map(({ shape }, index) =>
      <ShapeView key={index} shape={shape} back={back} axis={axis} />)}</g>
    {board.parts.filter((part) => part.side !== side).map((part) => <Footprint key={part.id} part={part} side={side} axis={axis} />)}
    {board.parts.filter((part) => part.side === side).map((part) => <Footprint key={part.id} part={part} side={side} axis={axis} />)}
  </>;
});
