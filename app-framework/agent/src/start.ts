import path from 'node:path';
import express from 'express';
import { ServiceBroker, type BrokerOptions } from 'moleculer';
import { createProxyMiddleware } from 'http-proxy-middleware';
import { CLIENT_DOCUMENT } from '@activitypods/app-manifest';
import AgentService from './services/agent.ts';
import ClientDocumentsService from './services/client-documents.ts';
import ApiService from './services/api.ts';

export interface AgentOptions {
  // Where the agent key and the configuration are kept
  dataDir: string;
  manifestPath: string;
  // Build of the frontend, served in production
  frontendDir: string;
  // Services of the app, loaded from the *.service.ts or *.service.js files
  servicesDir?: string;
  publicUrl?: string;
  port?: number;
  // Vite dev server, reached through the backend in development
  viteUrl?: string;
  production?: boolean;
  brokerOptions?: BrokerOptions;
}

export const startAgent = async ({
  dataDir,
  manifestPath,
  frontendDir,
  servicesDir,
  publicUrl = process.env.PUBLIC_URL || 'http://localhost:4000',
  port = Number(process.env.PORT || 4000),
  viteUrl = `http://127.0.0.1:${process.env.VITE_PORT || 5173}`,
  production = process.env.NODE_ENV === 'production',
  brokerOptions
}: AgentOptions) => {
  publicUrl = publicUrl.replace(/\/?$/, '/');
  const clientId = new URL(CLIENT_DOCUMENT, publicUrl).href;

  const broker = new ServiceBroker({
    logger: { type: 'Console', options: { formatter: 'short' } },
    ...brokerOptions,
    metadata: { dataDir, publicUrl, clientId, ...brokerOptions?.metadata }
  });

  broker.createService({ name: 'agent', mixins: [AgentService], settings: { dataDir, clientId } });
  broker.createService({ name: 'client-documents', mixins: [ClientDocumentsService], settings: { manifestPath, publicUrl } });
  const api = broker.createService(ApiService);
  if (servicesDir) broker.loadServices(servicesDir, '*.service.{ts,js}');

  await broker.start();

  const app = express();

  app.get([`/${CLIENT_DOCUMENT}`, '/access-needs/:file'], async (req, res, next) => {
    try {
      const document = await broker.call('client-documents.get', { path: req.path.slice(1) });
      if (!document) return res.sendStatus(404);
      // The Pod provider's frontend fetches these documents from another origin
      res.set('Access-Control-Allow-Origin', '*');
      res.json(document);
    } catch (e) {
      next(e);
    }
  });

  app.use(api.express());
  // moleculer-web rewrites req.url before handing over unmatched requests
  app.use((req, res, next) => (req.originalUrl.startsWith('/api/') ? res.sendStatus(404) : next()));

  const server = app.listen(port, () => broker.logger.info(`Listening on ${publicUrl}`));

  if (production) {
    app.use(express.static(frontendDir, { index: false }));
    app.get('/{*path}', (_req, res) => res.sendFile(path.join(frontendDir, 'index.html')));
  } else {
    // Frontend and backend must share the same origin, so Vite is reached through the backend
    const viteProxy = createProxyMiddleware({ target: viteUrl, ws: true });
    app.use(viteProxy);
    server.on('upgrade', viteProxy.upgrade);
  }

  app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const status = err.code >= 400 && err.code < 600 ? err.code : 500;
    if (status === 500) broker.logger.error(err);
    res.status(status).json({ message: status === 500 ? 'Internal error' : err.message, type: err.type });
  });

  return { broker, app, server };
};
