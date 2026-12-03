export type Point = { x: number; y: number };
export type Bounds = { x: number; y: number; width: number; height: number };
export type Shape =
  | { kind: 'path'; points: Point[]; closed: boolean; solid: boolean; stroke: number }
  | { kind: 'circle'; center: Point; radius: number; solid: boolean; stroke: number }
  | { kind: 'text'; center: Point; angle: number; text: string; size: number; align: 'start' | 'middle' | 'end' };

export function rotate(point: Point, degrees: number): Point {
  const angle = degrees * Math.PI / 180;
  return {
    x: point.x * Math.cos(angle) - point.y * Math.sin(angle),
    y: point.x * Math.sin(angle) + point.y * Math.cos(angle),
  };
}

export function place(point: Point, origin: Point, kicadAngle: number): Point {
  const turned = rotate(point, -kicadAngle);
  return { x: origin.x + turned.x, y: origin.y + turned.y };
}

export function arcPoints(a: Point, mid: Point, b: Point): Point[] {
  const x = mid.x - a.x;
  const y = mid.y - a.y;
  const u = b.x - a.x;
  const v = b.y - a.y;
  const determinant = 2 * (x * v - y * u);
  if (Math.abs(determinant) < 1e-9) return [a, mid, b];

  const length1 = x * x + y * y;
  const length2 = u * u + v * v;
  const center = { x: a.x + (v * length1 - y * length2) / determinant, y: a.y + (x * length2 - u * length1) / determinant };
  const angleOf = (point: Point) => Math.atan2(point.y - center.y, point.x - center.x);
  const tau = 2 * Math.PI;
  const forward = (angle: number) => (angle + tau) % tau;
  const start = angleOf(a);
  const end = forward(angleOf(b) - start);
  const span = forward(angleOf(mid) - start) <= end ? end : end - tau;
  const radius = Math.hypot(a.x - center.x, a.y - center.y);
  const segments = Math.ceil(Math.min(96, Math.max(2, Math.abs(span) * Math.max(12, Math.sqrt(radius / 0.08)))));
  return Array.from({ length: segments + 1 }, (_, index) => {
    if (index === 0) return a;
    if (index === segments) return b;
    const angle = start + span * index / segments;
    return { x: center.x + radius * Math.cos(angle), y: center.y + radius * Math.sin(angle) };
  });
}

export function boundsOf(points: Iterable<Point>): Bounds | undefined {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const point of points) {
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  }
  if (!Number.isFinite(minX)) return undefined;
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function shapePoints(shape: Shape): Point[] {
  if (shape.kind === 'path') return shape.points;
  const radius = shape.kind === 'circle' ? shape.radius : 0;
  return [
    { x: shape.center.x - radius, y: shape.center.y - radius },
    { x: shape.center.x + radius, y: shape.center.y + radius },
  ];
}

export function mirrorPoint(point: Point, axis: number, back: boolean): Point {
  return back ? { x: 2 * axis - point.x, y: point.y } : point;
}
