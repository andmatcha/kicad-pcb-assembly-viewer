import express from 'express';
import type { ErrorRequestHandler, RequestHandler } from 'express';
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

export function createApp(progress: Progress, staticRoot: string) {
  const app = express();
  app.disable('x-powered-by');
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
