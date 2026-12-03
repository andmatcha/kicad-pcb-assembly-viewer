import assert from 'node:assert/strict';
import test from 'node:test';
import { padOnSide, parseBoard } from '../src/board.ts';
import { arcPoints, mirrorPoint } from '../src/geometry.ts';
import { readExpression } from '../src/sexpression.ts';
import { boardFixture } from './board-fixture.ts';

test('KiCad の構文、配置、裏面、DNP、スルーホールを読み込む', () => {
  const board = parseBoard(boardFixture, 'x', 'sample.kicad_pcb');
  assert.deepEqual(board.parts.map((p) => p.reference), ['C1', 'J1', 'R2', 'R10']);
  assert.equal(board.outlines.length, 2);
  assert.deepEqual(board.bounds, { x: 0, y: 0, width: 72, height: 40 });
  assert.equal(board.parts[0].dnp, true);
  assert.equal(board.parts[3].side, 'back');
  const [pad] = board.parts[2].pads;
  assert.deepEqual(pad.center, { x: 18, y: 14 });
  assert.equal(pad.angle, -90);
  assert.equal(padOnSide(pad, 'back'), false);
  assert.equal(padOnSide(board.parts[1].pads[0], 'back'), true);
  assert.deepEqual(mirrorPoint(board.parts[3].position!, 36, true), { x: 11, y: 16 });
});

test('リファレンスと UUID が重複しても、位置を安定して区別する', () => {
  const input = boardFixture.replace('R10', 'R2').replace('r10', 'r2');
  const ids = () => parseBoard(input, 'x', 'x').parts.filter((p) => p.reference === 'R2').map((p) => p.id);
  assert.deepEqual(ids(), ['index:0', 'index:2']);
});

test('クォートと括弧を検証し、円弧は中間点側を通る', () => {
  assert.deepEqual(readExpression(String.raw`(test "a(\"b\")" "(C)")`), ['test', 'a("b")', '(C)']);
  assert.throws(() => parseBoard('(kicad_pcb (version 20260206)', 'x', 'x'), /括弧/);
  assert.throws(() => parseBoard('(svg (version 20260206))', 'x', 'x'), /基板形式/);
  assert.equal(parseBoard('(kicad_pcb (version 20260206))', 'x', 'x').bounds, undefined);
  assert.ok(arcPoints({x: 1, y: 0}, {x: 0, y: -1}, {x: -1, y: 0}).every((p) => p.y <= 0));
});
