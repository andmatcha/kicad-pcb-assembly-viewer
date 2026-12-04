import { arcPoints, boundsOf, place, rotate, shapePoints } from './geometry.ts';
import type { Bounds, Point, Shape } from './geometry.ts';
import { atom, field, lists, readExpression, valueOf } from './sexpression.ts';
import type { List } from './sexpression.ts';

export type Side = 'front' | 'back';
export type Graphic = { layer: string; shape: Shape };
export type Pad = {
  center: Point; angle: number; width: number; height: number; radius: number;
  layers: string[]; drill?: { width: number; height: number; offset: Point }; copper: boolean;
};
export type Part = {
  id: string; reference?: string; value?: string; name?: string; mpn?: string; digikeyUrl?: string; side?: Side; position?: Point;
  dnp: boolean; graphics: Graphic[]; pads: Pad[]; bounds?: Bounds;
};
export type Board = {
  hash: string; filename: string; outlines: Shape[]; silk: Graphic[]; parts: Part[];
  bounds?: Bounds; unsupported: number;
};

export const MAX_FILE_BYTES = 20 * 1024 * 1024;
export const MAX_PARTS = 2500;
export const MAX_DRAW_ITEMS = 35000;
const refs = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

export function samePartType(first: Part, second: Part): boolean {
  if (first.mpn || second.mpn) return !!first.mpn && first.mpn === second.mpn;
  const value = first.value?.trim();
  const footprint = first.name?.trim();
  return !!value && !!footprint && value === second.value?.trim() && footprint === second.name?.trim();
}

const digiKeyHost = /^(?:www\.)?digikey\.(?:jp|com|ca|co\.uk|com\.au|co\.nz|de|fr|it|es|kr|cn)$/i;
const productPath = /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?products\/detail\/[^/]+\/[^/]+\/\d+\/?$/i;

function digiKeyProductUrl(value: string | undefined): string | undefined {
  if (!value) return;
  const url = URL.parse(value);
  if (url?.protocol === 'https:' && !url.username && !url.password && !url.port &&
      digiKeyHost.test(url.hostname) && productPath.test(url.pathname)) {
    return url.origin + url.pathname;
  }
}

function numeric(node: List | undefined, index: number): number | undefined {
  const text = atom(node, index);
  if (text === undefined || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text)) return;
  const value = Number(text);
  if (Number.isFinite(value) && Math.abs(value) <= 1e6) return value;
}

function coordinates(node: List | undefined, start = 1): Point | undefined {
  const x = numeric(node, start);
  const y = numeric(node, start + 1);
  if (x !== undefined && y !== undefined) return { x, y };
}

function visibleLayer(layer: string | undefined): layer is string {
  return layer === 'Edge.Cuts' || /^[FB]\.(?:SilkS|Fab|CrtYd)$/.test(layer ?? '');
}

function textShape(node: List, text: string, origin: Point, angle: number): Shape | undefined {
  const position = coordinates(field(node, 'at'));
  const effects = field(node, 'effects');
  if (!position || !text || node.includes('hide') ||
      valueOf(node, 'hide') === 'yes' || effects?.includes('hide') ||
      (effects && valueOf(effects, 'hide') === 'yes')) return;
  const size = effects && numeric(field(field(effects, 'font') ?? [], 'size'), 2);
  const justify = effects && field(effects, 'justify');
  return {
    kind: 'text', center: place(position, origin, angle),
    angle: -(numeric(field(node, 'at'), 3) ?? 0), text, size: size || 1,
    align: justify?.includes('left') ? 'start' : justify?.includes('right') ? 'end' : 'middle',
  };
}

function graphicShape(node: List, origin: Point, angle: number): Shape | undefined {
  const type = atom(node, 0)?.slice(3);
  const start = coordinates(field(node, 'start'));
  const end = coordinates(field(node, 'end'));
  const stroke = numeric(field(field(node, 'stroke') ?? [], 'width'), 1)
    ?? numeric(field(node, 'width'), 1) ?? 0.12;
  const fill = valueOf(node, 'fill');
  const solid = fill === 'solid' || fill === 'yes';
  if (type === 'circle') {
    const center = coordinates(field(node, 'center'));
    if (center && end) return {
      kind: 'circle', center: place(center, origin, angle), radius: Math.hypot(end.x - center.x, end.y - center.y),
      solid, stroke,
    };
    return;
  }
  if (type === 'text') return textShape(node, atom(node, atom(node, 0) === 'fp_text' ? 2 : 1) ?? '', origin, angle);
  let points: Point[] | undefined;
  if (type === 'line' && start && end) points = [start, end];
  if (type === 'rect' && start && end) points = [start, { x: end.x, y: start.y }, end, { x: start.x, y: end.y }];
  if (type === 'arc' && start && end) {
    const mid = coordinates(field(node, 'mid'));
    if (mid) points = arcPoints(start, mid, end);
  }
  if (type === 'poly') {
    points = lists(field(node, 'pts') ?? []).map((item) => coordinates(item)).filter((p) => p !== undefined);
  }
  if (!points || points.length < 2) return;
  return {
    kind: 'path', points: points.map((point) => place(point, origin, angle)),
    closed: type === 'rect' || type === 'poly', solid, stroke,
  };
}

function readPad(node: List, origin: Point, footprintAngle: number): Pad | undefined {
  const at = field(node, 'at');
  const point = coordinates(at);
  const size = coordinates(field(node, 'size'));
  const shape = atom(node, 3);
  if (!point || !size || size.x <= 0 || size.y <= 0 || !['circle', 'oval', 'rect', 'roundrect'].includes(shape ?? '')) return;
  if (field(node, 'padstack') || field(node, 'chamfer')) return;
  const hole = field(node, 'drill');
  const drillIndex = atom(hole, 1) === 'oval' ? 2 : 1;
  const drillWidth = numeric(hole, drillIndex);
  const drillHeight = numeric(hole, drillIndex + 1) ?? drillWidth;
  const offset = hole ? coordinates(field(hole, 'offset')) : undefined;
  const copper = atom(node, 2) !== 'np_thru_hole';
  const layers = (field(node, 'layers') ?? []).slice(1).filter((item): item is string => typeof item === 'string');
  const radius = Math.min(size.x, size.y) / 2;
  const ratio = numeric(field(node, 'roundrect_rratio'), 1) ?? 0.25;
  return {
    center: place(point, origin, footprintAngle), angle: -(numeric(at, 3) ?? 0),
    width: size.x, height: size.y, layers, copper,
    radius: shape === 'rect' ? 0 : shape === 'roundrect' ? Math.max(0, Math.min(radius, radius * 2 * ratio)) : radius,
    drill: drillWidth && drillHeight ? { width: drillWidth, height: drillHeight, offset: offset ?? { x: 0, y: 0 } } : undefined,
  };
}

export function padPoints(pad: Pad): Point[] {
  const x = pad.width / 2;
  const y = pad.height / 2;
  return [{ x: -x, y: -y }, { x, y: -y }, { x, y }, { x: -x, y }].map((point) => {
    const turned = rotate(point, pad.angle);
    return { x: turned.x + pad.center.x, y: turned.y + pad.center.y };
  });
}

export function padOnSide(pad: Pad, side: Side): boolean {
  const prefix = side === 'front' ? 'F' : 'B';
  return !!pad.drill || pad.layers.includes('*.Cu') || pad.layers.includes('F&B.Cu') ||
    pad.layers.includes(prefix + '.Cu');
}

export function parseBoard(source: string, hash: string, filename: string): Board {
  const root = readExpression(source);
  const version = Number(valueOf(root, 'version'));
  if (root[0] !== 'kicad_pcb' || !Number.isInteger(version) || version < 20210101 || version > 20261231) {
    throw new Error('対応する KiCad 基板形式ではありません。KiCad 10 で保存したファイルを選択してください。');
  }
  const board: Board = { hash, filename, outlines: [], silk: [], parts: [], unsupported: 0 };
  const origin = { x: 0, y: 0 };
  const footprints = lists(root).filter((node) => node[0] === 'footprint');
  if (footprints.length > MAX_PARTS) throw new Error('フットプリント数が処理上限を超えています。');
  const ids = new Map<string, number>();
  const getId = (node: List) => valueOf(node, 'uuid') ?? valueOf(node, 'tstamp');
  for (const footprint of footprints) {
    const id = getId(footprint);
    if (id) ids.set(id, (ids.get(id) ?? 0) + 1);
  }
  const addGraphic = (node: List, point: Point, angle: number, destination: Graphic[], property?: string) => {
    const layer = valueOf(node, 'layer');
    if (!visibleLayer(layer)) return;
    const isText = property !== undefined || ['gr_text', 'fp_text'].includes(String(node[0]));
    const shape = property === undefined ? graphicShape(node, point, angle) : textShape(node, property, point, angle);
    if (shape && layer === 'Edge.Cuts') board.outlines.push(shape);
    else if (shape) destination.push({ layer, shape });
    else if (!isText) board.unsupported++;
  };

  for (const node of lists(root)) {
    if (atom(node, 0)?.startsWith('gr_')) addGraphic(node, origin, 0, board.silk);
  }
  let numberOfShapes = board.outlines.length + board.silk.length;
  for (const [index, node] of footprints.entries()) {
    const at = field(node, 'at');
    const position = coordinates(at);
    const angle = numeric(at, 3) ?? 0;
    const layer = valueOf(node, 'layer');
    const side = layer === 'F.Cu' ? 'front' : layer === 'B.Cu' ? 'back' : undefined;
    const id = getId(node);
    const part: Part = {
      id: id && /^[\x21-\x7e]{1,100}$/.test(id) && ids.get(id) === 1 ? 'file:' + id : 'index:' + index,
      name: atom(node, 1), side, position, graphics: [], pads: [],
      dnp: field(node, 'attr')?.includes('dnp') === true || valueOf(node, 'dnp') === 'yes',
    };
    for (const child of lists(node)) {
      const key = atom(child, 0);
      if (key === 'property' || key === 'fp_text') {
        const property = atom(child, 1)?.toLowerCase();
        if (property === 'reference' || property === 'value') part[property] = atom(child, 2);
        if (key === 'property') {
          const value = atom(child, 2);
          if (property === 'mpn' || property === 'manufacturer part number') part.mpn ??= value?.trim() || undefined;
          part.digikeyUrl ??= digiKeyProductUrl(value);
        }
        if (position && (key === 'fp_text' || property === 'reference' || property === 'value')) {
          const text = atom(child, 2) ?? '';
          addGraphic(child, position, angle, part.graphics, text === '${REFERENCE}' ? (part.reference ?? text) : text);
        }
      } else if (position && key === 'pad') {
        const pad = readPad(child, position, angle);
        if (pad) part.pads.push(pad);
        else board.unsupported++;
      } else if (position && key?.startsWith('fp_')) {
        addGraphic(child, position, angle, part.graphics);
      }
    }
    const points = [
      ...(position ? [position] : []),
      ...part.graphics.filter(({ shape }) => shape.kind !== 'text').flatMap(({ shape }) => shapePoints(shape)),
      ...part.pads.flatMap(padPoints),
    ];
    part.bounds = boundsOf(points);
    board.parts.push(part);
    numberOfShapes += part.graphics.length + part.pads.length + 1;
  }
  if (numberOfShapes > MAX_DRAW_ITEMS) throw new Error('描画要素数が処理上限を超えています。');
  board.parts.sort((a, b) => refs.compare(a.reference ?? '', b.reference ?? ''));
  board.bounds = boundsOf(board.outlines.flatMap(shapePoints)) ?? boundsOf(board.parts.flatMap(({ bounds }) => bounds ? [
    bounds, { x: bounds.x + bounds.width, y: bounds.y + bounds.height },
  ] : []));
  return board;
}
