import express from 'express';
import { join } from 'node:path';
import { DIGIKEY_PRODUCT_PATH, digiKeyPartNumber, digiKeyProductUrl } from '../src/digikey.ts';
import { cacheDigiKeyLookup, createDigiKeyLookup } from './digikey.ts';
import type { DigiKeyLookup } from './digikey.ts';
import type { ErrorRequestHandler, RequestHandler } from 'express';
import { appDataDirectory } from './database.ts';
import type { openProgress } from './database.ts';

type Progress = ReturnType<typeof openProgress>;
const validHash = /^[0-9a-f]{64}$/;
const validId = /^(?:file:[\x21-\x7e]{1,100}|index:[0-9]{1,6})$/;

const requireLocalOrigin: RequestHandler<{ hash: string }> = (request, response, next) => {
  if (request.headers.origin !== 'http://' + request.headers.host) {
    response.status(403).json({ error: 'アプリの画面から進捗を更新してください。' });
    return;
  }
  next();
};

export function createApp(progress: Progress, staticRoot: string,
  lookupDigiKey: DigiKeyLookup = createDigiKeyLookup(join(appDataDirectory(), 'digikey')),
) {
  const app = express();
  app.disable('x-powered-by');
  const findDigiKeyProduct = cacheDigiKeyLookup(lookupDigiKey);
  app.use((request, response, next) => {
    const host = '127.0.0.1:' + request.socket.localPort;
    if (request.headers.host !== host) {
      response.status(403).json({ error: '表示されたローカルURLでアプリを開いてください。' });
      return;
    }
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Content-Security-Policy',
      "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    next();
  });
  app.use('/api', (_request, response, next) => {
    response.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.get(DIGIKEY_PRODUCT_PATH, async (request, response) => {
    response.setHeader('Referrer-Policy', 'no-referrer');
    if (request.method !== 'GET' || request.get('Sec-Fetch-Site') !== 'same-origin' ||
        request.get('Sec-Fetch-Mode') !== 'navigate' || request.get('Sec-Fetch-User') !== '?1') {
      response.status(403).type('text').send('アプリの部品リストから DigiKey の型番リンクを開いてください。');
      return;
    }
    const partNumber = digiKeyPartNumber(request.query.partNumber);
    if (!partNumber) {
      response.status(400).type('text').send('DigiKey の注文番号を読み取れませんでした。');
      return;
    }
    try {
      const url = digiKeyProductUrl(await findDigiKeyProduct(partNumber));
      if (url) response.redirect(303, url);
      else response.status(404).type('text').send('一致する DigiKey の商品ページが見つかりませんでした。');
    } catch {
      response.status(502).type('text').send('DigiKey に照会できませんでした。インターネット接続と dktools の設定を確認し、アプリから型番リンクを押し直してください。');
    }
  });
  app.get('/api/progress/:hash', (request, response) => {
    if (!validHash.test(request.params.hash)) {
      response.status(400).json({ error: '基板識別子が不正です。' });
      return;
    }
    response.json({ checked: progress.list(request.params.hash) });
  });
  app.put('/api/progress/:hash', requireLocalOrigin, (request, response, next) => {
    if (!request.is('application/json')) {
      response.status(403).json({ error: 'アプリの画面から進捗を更新してください。' });
      return;
    }
    next();
  }, express.json({ limit: '2kb' }), (request, response) => {
    const { footprintId, checked } = request.body ?? {};
    if (!validHash.test(request.params.hash) || typeof footprintId !== 'string' ||
        !validId.test(footprintId) || typeof checked !== 'boolean') {
      response.status(400).json({ error: '進捗データが不正です。' });
      return;
    }
    progress.set(request.params.hash, footprintId, checked);
    response.sendStatus(204);
  });
  app.delete('/api/progress/:hash', requireLocalOrigin, (request, response) => {
    if (!validHash.test(request.params.hash)) {
      response.status(400).json({ error: '基板識別子が不正です。' });
      return;
    }
    progress.reset(request.params.hash);
    response.sendStatus(204);
  });
  app.use('/api', (_request, response) => {
    response.status(404).json({ error: '該当する操作はありません。' });
  });
  app.use(express.static(staticRoot, { index: 'index.html' }));
  const reportError: ErrorRequestHandler = (error, _request, response, next) => {
    if (response.headersSent) return next(error);
    if (error.status === 400 || error.status === 413) {
      response.status(error.status).json({ error: '進捗データを読み込めませんでした。' });
    } else {
      console.error('進捗データベースの操作に失敗しました。', error);
      response.status(500).json({ error: '進捗にアクセスできませんでした。' });
    }
  };
  app.use(reportError);
  return app;
}
