import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/app.ts';
import { openProgress } from '../server/database.ts';
import type { DigiKeyLookup } from '../server/digikey.ts';
import { boardFixture } from './board-fixture.ts';

async function launchLocal(path: string, lookupDigiKey?: DigiKeyLookup) {
  const progress = openProgress(path);
  const server = createApp(progress, join(process.cwd(), 'dist'), lookupDigiKey).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('ローカル URL を取得できません。');
  expect(address.address).toBe('127.0.0.1');
  return {
    url: 'http://127.0.0.1:' + address.port,
    async stop() {
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
      progress.close();
    },
  };
}

let directory: string;
let server: Awaited<ReturnType<typeof launchLocal>>;
function dbPath() { return join(directory, 'progress.sqlite'); }

test.beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'pcb-browser-test-'));
  server = await launchLocal(dbPath());
});

test.afterEach(async () => {
  await server.stop();
  await rm(directory, { recursive: true, force: true });
});

async function openBoard(page: Page, data = boardFixture, name = 'assembly.kicad_pcb') {
  await page.locator('input[type="file"]').setInputFiles({
    name, mimeType: 'application/octet-stream', buffer: Buffer.from(data),
  });
}

function count(page: Page) { return page.getByLabel('実装進捗'); }
function part(page: Page, id: string) { return page.locator(`svg [data-part-id="${id}"]`); }

test('初期画面に最新5件を表示し、基板と進捗を履歴から開き直せる', async ({ page }) => {
  await page.goto(server.url);
  await expect(page.getByRole('heading', { name: '最近開いた基板' })).toHaveCount(0);

  for (let edition = 1; edition <= 6; edition++) {
    const filename = `board-${edition}.kicad_pcb`;
    await openBoard(page, boardFixture.replace('"1k"', `"${edition}k"`), filename);
    await expect(page.locator('.filename')).toHaveText(filename);
    if (edition === 2) {
      await page.getByRole('checkbox', { name: 'J1を実装済みにする' }).check();
      await expect(count(page)).toHaveText('1 / 3（33.3%）');
      await expect(page.getByText('進捗を保存中…')).toHaveCount(0);
    }
  }

  await openBoard(page, '(kicad_pcb (version 20260206)', 'invalid.kicad_pcb');
  await expect(page.getByRole('alert')).toContainText('括弧');
  await page.reload();
  const history = page.getByRole('region', { name: '最近開いた基板' });
  const names = history.locator('button span');
  await expect(names).toHaveText([6, 5, 4, 3, 2].map((edition) => `board-${edition}.kicad_pcb`));
  await history.getByRole('button', { name: /^board-2\.kicad_pcb/ }).click();
  await expect(page.locator('.filename')).toHaveText('board-2.kicad_pcb');
  await expect(page.getByText('2k', { exact: true })).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'J1を実装済みにする' })).toBeChecked();
  await expect(count(page)).toHaveText('1 / 3（33.3%）');

  await page.reload();
  await expect(names).toHaveText([2, 6, 5, 4, 3].map((edition) => `board-${edition}.kicad_pcb`));
});

test('履歴を保存できないブラウザーでも基板をファイルから開ける', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'indexedDB', { get() { throw new Error('storage unavailable'); } });
  });
  await page.goto(server.url);
  await expect(page.getByText('最近開いた基板の履歴を読み込めませんでした。')).toBeVisible();
  await openBoard(page);
  await expect(page.locator('.filename')).toHaveText('assembly.kicad_pcb');
  await expect(count(page)).toHaveText('0 / 3（0%）');
  await expect(page.getByText('この基板を最近開いた履歴に保存できませんでした。')).toBeVisible();
});

test('表裏の描画、ズーム後のクリック、部品リストのキーボード操作、読み込み失敗から復旧', async ({ page }) => {
  await page.goto(server.url);
  await openBoard(page);
  await expect(page.getByRole('row')).toHaveCount(5);
  await expect(page.getByText('DNP（実装対象外）')).toBeVisible();
  const preview = page.locator('svg.board-svg');
  const initialView = await preview.getAttribute('viewBox');
  await part(page, 'file:r2').locator('.pad').first().hover();
  await page.mouse.wheel(0, -250);
  await expect(preview).not.toHaveAttribute('viewBox', initialView!);
  const zoomed = await preview.getAttribute('viewBox');
  const viewport = (await preview.boundingBox())!;
  await page.mouse.move(viewport.x + 35, viewport.y + 45);
  await page.mouse.down();
  await page.mouse.move(viewport.x + 57, viewport.y + 53, { steps: 3 });
  await page.mouse.up();
  await expect(preview).not.toHaveAttribute('viewBox', zoomed!);
  await part(page, 'file:r2').locator('.pad').first().click();
  await expect(page.getByRole('button', { name: 'R2', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const width = (await preview.getAttribute('viewBox'))?.split(' ')[2];
  await page.getByRole('button', { name: 'R10' }).press('Enter');
  await expect(preview).toHaveAttribute('aria-label', '裏面の基板プレビュー');
  await expect(preview.locator('text', { hasText: 'BOTTOM' })).toBeVisible();
  await expect(preview.locator('.highlight')).toBeVisible();
  await expect(part(page, 'file:j1')).toHaveCount(0);
  expect((await preview.getAttribute('viewBox'))?.split(' ')[2]).toBe(width);
  await page.getByRole('button', { name: '表面', exact: true }).click();
  await expect(preview.locator('.highlight')).toHaveCount(0);

  await openBoard(page, '(kicad_pcb (version 20260206)');
  await expect(page.getByRole('alert')).toContainText('括弧');
  await expect(page.getByRole('row')).toHaveCount(5);
  await openBoard(page, boardFixture.replace('"R10"', '"R2"'));
  await expect(page.getByRole('alert')).toHaveCount(0);
  const repeated = page.getByRole('button', { name: 'R2', exact: true });
  await expect(repeated).toHaveCount(2);
  await repeated.nth(1).press('Space');
  await expect(preview).toHaveAttribute('aria-label', '裏面の基板プレビュー');
  await repeated.first().press('Enter');
  await expect(preview).toHaveAttribute('aria-label', '表面の基板プレビュー');
});

test('表裏のフットプリントはパッドのない領域でもクリックできる', async ({ page }) => {
  await page.goto(server.url);
  await openBoard(page);
  const preview = page.locator('svg.board-svg');

  async function clickAt(x: number, y: number) {
    const point = await preview.evaluate((svg, position) => {
      const result = new DOMPoint(position.x, position.y).matrixTransform((svg as SVGSVGElement).getScreenCTM()!);
      return { x: result.x, y: result.y };
    }, { x, y });
    await page.mouse.click(point.x, point.y);
  }

  await clickAt(18, 13);
  await expect(page.getByRole('button', { name: 'R2', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: '裏面', exact: true }).click();
  await clickAt(52, 26);
  await expect(preview.locator('.highlight')).toHaveCount(0);
  await clickAt(11, 16);
  await expect(page.getByRole('button', { name: 'R10', exact: true })).toHaveAttribute('aria-pressed', 'true');
});

test('選択中・同じ型番・実装済みを一覧と基板上で見分けられる', async ({ page }) => {
  const components = [
    ['F', 'A', '10k', '(property "MPN" "ABC-01")'],
    ['F', 'B', '22k', '(property "Manufacturer Part Number" "ABC-01")'],
    ['B', 'A', '10k', '(property "MPN" "ABC-01")'],
    ['F', 'A', '10k', '(property "MPN" "ABC-02")'],
    ['F', 'A', '100n', ''],
    ['F', 'A', '100n', ''],
    ['F', 'B', '100n', ''],
  ];
  const input = boardFixture.slice(0, -1) + components.map(([side, name, value, fields], index) =>
    `(footprint "Sample:${name}" (layer "${side}.Cu") (uuid "x${index + 1}") (at ${10 + index * 7} 33)
      (property "Reference" "X${index + 1}") (property "Value" "${value}") ${fields}
      (pad "1" smd rect (at 0 0) (size 1 1) (layers "${side}.Cu")))`,
  ).join('\n') + ')';
  await page.goto(server.url);
  await openBoard(page, input);
  const row = (id: string) => page.locator(`tr[data-row-id="file:${id}"]`);
  const highlight = (kind: string, id: string) => page.locator(`svg .${kind}[data-highlight-id="file:${id}"]`);
  const x2Check = page.getByRole('checkbox', { name: 'X2を実装済みにする', exact: true });

  await page.getByRole('button', { name: 'X1', exact: true }).click();
  await expect(row('x1')).toHaveCSS('background-color', 'rgb(255, 211, 160)');
  await expect(row('x2')).toHaveCSS('background-color', 'rgb(255, 240, 223)');
  await expect(row('x3')).toHaveAttribute('data-related', 'true');
  await expect(row('x4')).not.toHaveAttribute('data-related', 'true');
  await expect(highlight('highlight', 'x1')).toHaveCSS('stroke', 'rgb(255, 157, 40)');
  await expect(highlight('related-highlight', 'x2')).toHaveCSS('stroke', 'rgb(255, 202, 137)');
  await expect(highlight('related-highlight', 'x3')).toHaveCount(0);

  await x2Check.check();
  await expect(highlight('checked-highlight', 'x2')).toHaveCSS('stroke', 'rgb(76, 224, 219)');
  await expect(highlight('related-highlight', 'x2')).toBeVisible();
  await part(page, 'file:x2').locator('.pad').click();
  await expect(row('x2')).toHaveAttribute('data-selected', 'true');
  await expect(highlight('highlight', 'x2')).toBeVisible();
  await expect(highlight('checked-highlight', 'x2')).toBeVisible();

  const blank = await page.locator('svg.board-svg').evaluate((svg) => {
    const { x, y } = new DOMPoint(34, 18).matrixTransform((svg as SVGSVGElement).getScreenCTM()!);
    return { x, y };
  });
  await page.mouse.move(blank.x, blank.y);
  await page.mouse.down();
  await page.mouse.move(blank.x + 20, blank.y + 10, { steps: 3 });
  await page.mouse.up();
  await expect(highlight('highlight', 'x2')).toBeVisible();

  await page.mouse.click(blank.x, blank.y);
  await expect(page.locator('svg .highlight, svg .related-highlight')).toHaveCount(0);
  await expect(row('x2')).toHaveAttribute('data-selected', 'false');
  await expect(row('x1')).not.toHaveAttribute('data-related', 'true');
  await expect(highlight('checked-highlight', 'x2')).toBeVisible();
  await expect(x2Check).toBeChecked();

  await page.getByRole('button', { name: 'X3', exact: true }).click();
  await expect(highlight('highlight', 'x3')).toBeVisible();
  await expect(row('x2')).toHaveAttribute('data-related', 'true');
  await expect(highlight('checked-highlight', 'x2')).toHaveCount(0);

  await page.getByRole('button', { name: 'X5', exact: true }).click();
  await expect(row('x6')).toHaveAttribute('data-related', 'true');
  await expect(row('x7')).not.toHaveAttribute('data-related', 'true');
  await expect(row('x2')).not.toHaveAttribute('data-related', 'true');
  await expect(highlight('related-highlight', 'x6')).toBeVisible();
  await expect(highlight('checked-highlight', 'x2')).toBeVisible();
  await x2Check.uncheck();
  await expect(highlight('checked-highlight', 'x2')).toHaveCount(0);
  await expect(highlight('highlight', 'x5')).toBeVisible();
});

test('PCB 内の DigiKey 商品 URL を型番から別タブで開く', async ({ page }) => {
  const product = 'https://www.digikey.jp/ja/products/detail/sample/ABC-01/123456';
  const board = boardFixture
    .replace('(property "Value" "1k")', `(property "Value" "1k")
      (property "MPN" "ABC-01") (property "Procurement Source" "${product}?tracking=sample")`)
    .replace('(uuid "j1") (at 20 26)', `(uuid "j1") (at 20 26) (property "DigiKey" "123-ORDER")
      (property "Datasheet" "https://mm.digikey.com/Volume0/sample.pdf")`)
    .replace('(uuid "r10") (at 61 16 180)', `(uuid "r10") (at 61 16 180)
      (property "Procurement Source" "https://www.digikey.jp.invalid/ja/products/detail/sample/ABC-01/123456")`);
  await page.context().route(product, (route) => route.fulfill({ body: '商品ページ', contentType: 'text/plain' }));
  await page.goto(server.url);
  await openBoard(page, board);

  const link = page.getByRole('link', { name: 'ABC-01', exact: true });
  await expect(page.getByRole('link')).toHaveCount(2);
  await expect(page.getByRole('link', { name: '123-ORDER', exact: true })).toHaveAttribute('href', '/api/digikey/product?partNumber=123-ORDER');
  await expect(link).toHaveAttribute('href', product);
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(page.getByText('1k', { exact: true })).toBeVisible();

  const newTab = page.waitForEvent('popup');
  await link.click();
  const popup = await newTab;
  await expect(popup).toHaveURL(product);
  await expect(page.getByRole('button', { name: 'R2', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await popup.close();
});

test('DigiKey の注文番号は型番リンクをクリックした時だけ照会する', async ({ page }) => {
  const product = 'https://www.digikey.jp/ja/products/detail/sample/ABC-01/123456';
  const order = '123/A-CT-ND';
  const queries: string[] = [];
  await server.stop();
  server = await launchLocal(dbPath(), async (partNumber) => {
    queries.push(partNumber);
    return partNumber === order ? product : undefined;
  });
  await page.context().route(product, (route) => route.fulfill({ body: '商品ページ', contentType: 'text/plain' }));
  await page.goto(server.url);
  const board = boardFixture
    .replace('(property "Value" "1k")', `(property "Value" "1k")
      (property "Manufacturer Part Number" "ABC-01") (property "Digi-Key Part Number" "${order}")`)
    .replace('(uuid "r10") (at 61 16 180)', '(uuid "r10") (at 61 16 180) (property "DigiKey" "UNKNOWN-ORDER")');
  await openBoard(page, board);
  const link = page.getByRole('link', { name: 'ABC-01', exact: true });
  await expect(link).toHaveAttribute('href', '/api/digikey/product?partNumber=123%2FA-CT-ND');
  const backgroundRequest = await page.request.get(server.url + '/api/digikey/product?partNumber=123%2FA-CT-ND');
  expect(backgroundRequest.status()).toBe(403);
  expect(queries).toEqual([]);

  const popupOpened = page.waitForEvent('popup');
  await link.click();
  const popup = await popupOpened;
  await expect(popup).toHaveURL(product);
  await popup.close();
  expect(queries).toEqual([order]);
  await expect(page.getByRole('button', { name: 'R2', exact: true })).toHaveAttribute('aria-pressed', 'false');

  const failureOpened = page.waitForEvent('popup');
  await page.getByRole('link', { name: 'UNKNOWN-ORDER', exact: true }).click();
  const failure = await failureOpened;
  await expect(failure.getByText('一致する DigiKey の商品ページが見つかりませんでした。')).toBeVisible();
  await failure.close();
  expect(queries).toEqual([order, 'UNKNOWN-ORDER']);
});

test('進捗を保存し、ブラウザーとサーバーを開き直して同じ内容だけを復元する', async ({ browser, page }) => {
  const external: string[] = [];
  await page.context().route('**/*', (route) => {
    if (new URL(route.request().url()).origin === server.url) return route.continue();
    external.push(route.request().url());
    return route.abort();
  });
  await page.goto(server.url);
  await openBoard(page);
  await expect(count(page)).toHaveText('0 / 3（0%）');
  await page.getByRole('button', { name: 'J1' }).click();
  const front = page.getByRole('checkbox', { name: 'R2を実装済みにする', exact: true });
  const back = page.getByRole('checkbox', { name: 'R10を実装済みにする' });
  const calls: Array<{ keys: string[]; checked: boolean }> = [];
  page.on('request', (request) => {
    if (request.method() === 'PUT') {
      const payload = request.postDataJSON();
      calls.push({ keys: Object.keys(payload).sort(), checked: payload.checked });
    }
  });
  await front.check();
  await back.check();
  await expect(count(page)).toHaveText('2 / 3（66.6%）');
  await expect(page.getByRole('button', { name: 'J1' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: '表面', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await front.uncheck();
  await expect(count(page)).toHaveText('1 / 3（33.3%）');
  await expect(page.getByText('進捗を保存中…')).toHaveCount(0);
  expect(calls).toHaveLength(3);
  expect(calls.every((call) => call.keys.join(',') === 'checked,footprintId')).toBe(true);
  expect(external).toEqual([]);

  await server.stop();
  server = await launchLocal(dbPath());
  const next = await browser.newPage();
  await next.context().route('**/*', (route) =>
    new URL(route.request().url()).origin === server.url ? route.continue() : route.abort());
  try {
    await next.goto(server.url);
    await openBoard(next);
    await expect(count(next)).toHaveText('1 / 3（33.3%）');
    await expect(next.getByRole('checkbox', { name: 'R10を実装済みにする' })).toBeChecked();
    await next.getByRole('button', { name: '裏面', exact: true }).click();
    await expect(next.locator('svg .checked-highlight[data-highlight-id="file:r10"]')).toBeVisible();
    await openBoard(next, boardFixture.replace('"1k"', '"2k"'));
    await expect(count(next)).toHaveText('0 / 3（0%）');
    await openBoard(next, '(kicad_pcb (version 20260206))');
    await expect(count(next)).toHaveText('0 / 0（割合 —）');
  } finally {
    await next.close();
  }
});

test('チェックの一括リセットは表示中の基板に適用され、失敗時は再試行できる', async ({ page }) => {
  const otherBoard = boardFixture.replace('"1k"', '"2k"');
  const reset = page.getByRole('button', { name: 'チェックをリセット' });
  const connector = page.getByRole('checkbox', { name: 'J1を実装済みにする' });
  const back = page.getByRole('checkbox', { name: 'R10を実装済みにする' });

  await page.goto(server.url);
  await openBoard(page, otherBoard);
  await expect(count(page)).toHaveText('0 / 3（0%）');
  await connector.check();
  await expect(page.getByText('進捗を保存中…')).toHaveCount(0);

  await openBoard(page, boardFixture, 'reset-target.kicad_pcb');
  await expect(page.locator('.filename')).toHaveText('reset-target.kicad_pcb');
  await expect(count(page)).toHaveText('0 / 3（0%）');
  await expect(reset).toBeDisabled();
  await connector.check();
  await back.check();
  await expect(count(page)).toHaveText('2 / 3（66.6%）');
  await expect(page.locator('svg .checked-highlight')).toHaveCount(1);

  page.once('dialog', (dialog) => dialog.dismiss());
  await reset.click();
  await expect(count(page)).toHaveText('2 / 3（66.6%）');

  await page.route('**/api/progress/**', (route) =>
    route.request().method() === 'DELETE' ? route.fulfill({ status: 500 }) : route.continue());
  page.once('dialog', (dialog) => dialog.accept());
  await reset.click();
  await expect(count(page)).toHaveText('0 / 3（0%）');
  await expect(connector).not.toBeChecked();
  await expect(back).not.toBeChecked();
  await expect(page.locator('svg .checked-highlight')).toHaveCount(0);
  await expect(page.getByRole('alert')).toContainText('未保存');
  await page.unroute('**/api/progress/**');
  await page.getByRole('button', { name: '再試行' }).click();
  await expect(page.getByText('進捗を保存中…')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);

  await page.reload();
  await openBoard(page, boardFixture, 'reset-target.kicad_pcb');
  await expect(count(page)).toHaveText('0 / 3（0%）');
  await openBoard(page, otherBoard, 'other.kicad_pcb');
  await expect(page.locator('.filename')).toHaveText('other.kicad_pcb');
  await expect(connector).toBeChecked();
});

test('実装済みチェックの保存中と完了後も一覧のスクロール位置が変わらない', async ({ page }) => {
  const board = boardFixture.slice(0, -1) + Array.from({ length: 35 }, (_, index) =>
    `(footprint "Sample:Pad" (layer "F.Cu") (at 30 20) (property "Reference" "X${index + 1}"))`,
  ).join('\n') + ')';
  await page.goto(server.url);
  await openBoard(page, board);
  await expect(count(page)).toHaveText('0 / 38（0%）');

  const list = page.locator('.list-scroll');
  await list.evaluate((element) => { element.scrollTop = element.scrollHeight; });
  const checkbox = page.getByRole('checkbox', { name: 'X35を実装済みにする' });
  await expect(checkbox).toBeInViewport();
  const layout = () => list.evaluate((element) => ({
    top: element.getBoundingClientRect().top,
    height: element.clientHeight,
    scrollTop: element.scrollTop,
  }));
  const initial = await layout();
  expect(initial.scrollTop).toBeGreaterThan(0);

  for (const checked of [true, false]) {
    let release = () => {};
    const pending = new Promise<void>((resolve) => { release = resolve; });
    const route = async (request: import('@playwright/test').Route) => {
      if (request.request().method() === 'PUT') await pending;
      await request.continue();
    };
    await page.route('**/api/progress/**', route);
    try {
      await checkbox.setChecked(checked);
      await expect(page.getByText('進捗を保存中…')).toBeVisible();
      expect(await layout()).toEqual(initial);
    } finally {
      release();
      await page.unrouteAll({ behavior: 'wait' });
    }
    await expect(page.getByText('進捗を保存中…')).toHaveCount(0);
    expect(await layout()).toEqual(initial);
  }
});

test('実装済み数と割合の桁が変わっても進捗の各欄は移動しない', async ({ page }) => {
  const board = boardFixture.slice(0, -1) + Array.from({ length: 63 }, (_, index) =>
    `(footprint "Sample:Pad" (layer "F.Cu") (at 30 20) (property "Reference" "X${index + 1}"))`,
  ).join('\n') + ')';
  await page.goto(server.url);
  await openBoard(page, board);

  const progress = count(page);
  await expect(progress).toHaveText('0 / 66（0%）');
  const positions = () => progress.evaluate((element) => [element, ...element.children].map((part) => {
    const { x, y, width } = part.getBoundingClientRect();
    return { x, y, width };
  }));
  const initial = await positions();
  expect(initial).toHaveLength(7);
  const checkbox = (number: number) => page.getByRole('checkbox', { name: `X${number}を実装済みにする`, exact: true });
  for (let index = 1; index <= 10; index++) {
    await checkbox(index).check();
    if (index === 7) {
      await expect(progress).toHaveText('7 / 66（10.6%）');
      expect(await positions()).toEqual(initial);
    }
  }
  await expect(progress).toHaveText('10 / 66（15.1%）');
  expect(await positions()).toEqual(initial);
  await checkbox(10).uncheck();
  await expect(progress).toHaveText('9 / 66（13.6%）');
  expect(await positions()).toEqual(initial);
  await expect(page.getByText('進捗を保存中…')).toHaveCount(0);
});

test('保存失敗時は操作結果を表示したまま再試行できる', async ({ page }) => {
  await page.goto(server.url);
  await openBoard(page);
  await expect(count(page)).toHaveText('0 / 3（0%）');
  const handler = (route: import('@playwright/test').Route) =>
    route.request().method() === 'PUT' ? route.fulfill({ status: 500 }) : route.continue();
  await page.route('**/api/progress/**', handler);
  await page.getByRole('checkbox', { name: 'J1を実装済みにする' }).check();
  await expect(count(page)).toHaveText('1 / 3（33.3%）');
  await expect(page.getByRole('alert')).toContainText('未保存');
  await page.unroute('**/api/progress/**', handler);
  const saved = page.waitForResponse((response) => response.request().method() === 'PUT' && response.status() === 204);
  await page.getByRole('button', { name: '再試行' }).click();
  await saved;
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.reload();
  await openBoard(page);
  await expect(count(page)).toHaveText('1 / 3（33.3%）');
});

test('一覧から離れた部品への移動と、大きい基板の描画を確認する', async ({ page }, testInfo) => {
  const largeBoard = boardFixture.slice(0, -1) + Array.from({ length: 1200 }, (_, index) => {
    const x = 1 + (index % 40) * 1.7;
    const y = 1 + Math.floor(index / 40) * 1.1;
    return `(footprint "Sample:Pad" (layer "B.Cu") (at ${x} ${y})
      (property "Reference" "X${index + 1}") (pad "1" smd rect (at 0 0) (size .6 .5) (layers "B.Cu")))`;
  }).join('\n') + ')';
  await page.goto(server.url);
  const started = performance.now();
  await openBoard(page, largeBoard);
  await expect(count(page)).toHaveText('0 / 1203（0%）', { timeout: 15000 });
  const initialMs = Math.round(performance.now() - started);
  await page.getByRole('button', { name: '裏面', exact: true }).click();
  const pad = part(page, 'index:1203').locator('.pad');
  await pad.click();
  await expect(page.getByRole('button', { name: 'X1200', exact: true })).toBeInViewport();
  await expect(page.getByRole('button', { name: 'X1200', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const metrics = { initialMs, totalFootprints: 1204, bytes: Buffer.byteLength(largeBoard) };
  console.log(testInfo.project.name, JSON.stringify(metrics));
  await testInfo.attach('large-board-timing', { body: JSON.stringify(metrics), contentType: 'application/json' });
  if (process.env.PCB_ACCEPTANCE_SCREENSHOT && testInfo.project.name === 'chrome') {
    await page.screenshot({ path: process.env.PCB_ACCEPTANCE_SCREENSHOT });
  }
});
