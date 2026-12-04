import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApp } from '../server/app.ts';
import { openProgress } from '../server/database.ts';
import { parseBoard } from '../src/board.ts';
import { summarize } from '../src/progress.ts';
import { boardFixture } from './board-fixture.ts';

test('表裏の対象を合計し、DNP を除外して、割合を小数第 1 位まで表示する', () => {
  const { parts } = parseBoard(boardFixture, '', '');
  const checked = new Set(['file:r2', 'file:r10', 'file:c1']);
  assert.deepEqual(summarize(parts, checked), { total: 3, count: 2, percent: '66.6%' });
  assert.deepEqual(summarize([], checked), { total: 0, count: 0, percent: '割合 —' });
});

test('保存 API は同一端末の正当な要求を処理し、再起動時に基板ごとに復元する', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'pcb-progress-test-'));
  const path = join(directory, 'progress.sqlite');
  const progress = openProgress(path);
  const server = createApp(progress, directory).listen(0, '127.0.0.1');
  const identity = 'a'.repeat(64);
  const otherBoard = 'b'.repeat(64);
  const footprintId = 'file:R1';
  try {
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const url = 'http://127.0.0.1:' + address.port;
    const requests = '/api/progress/' + identity;
    const toggle = (checked: boolean, origin = url) => fetch(url + requests, {
      method: 'PUT', headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ footprintId, checked }),
    });

    assert.equal((await toggle(true, 'https://example.invalid')).status, 403);
    assert.deepEqual(await (await fetch(url + requests)).json(), { checked: [] });
    assert.equal((await toggle(true)).status, 204);
    assert.equal((await toggle(true)).status, 204);
    assert.deepEqual(await (await fetch(url + requests)).json(), { checked: [footprintId] });
    assert.deepEqual(await (await fetch(url + '/api/progress/' + otherBoard)).json(), { checked: [] });
    assert.equal((await toggle(false)).status, 204);
    assert.deepEqual(await (await fetch(url + requests)).json(), { checked: [] });
    assert.equal((await toggle(true)).status, 204);
    assert.equal((await fetch(url + '/api/progress/' + otherBoard, {
      method: 'PUT', headers: { Origin: url, 'Content-Type': 'application/json' },
      body: JSON.stringify({ footprintId, checked: true }),
    })).status, 204);
    assert.equal((await fetch(url + requests, {
      method: 'DELETE', headers: { Origin: 'https://example.invalid' },
    })).status, 403);
    assert.deepEqual(await (await fetch(url + requests)).json(), { checked: [footprintId] });
    assert.equal((await fetch(url + '/api/progress/invalid', {
      method: 'DELETE', headers: { Origin: url },
    })).status, 400);

    for (let attempt = 0; attempt < 2; attempt++) {
      assert.equal((await fetch(url + requests, { method: 'DELETE', headers: { Origin: url } })).status, 204);
    }
    assert.deepEqual(await (await fetch(url + requests)).json(), { checked: [] });
  } finally {
    try {
      server.close();
      await once(server, 'close');
    } finally {
      progress.close();
    }
  }
  const reopened = openProgress(path);
  try {
    assert.deepEqual(reopened.list(identity), []);
    assert.deepEqual(reopened.list(otherBoard), [footprintId]);
  } finally {
    reopened.close();
    await rm(directory, { recursive: true, force: true });
  }
});
