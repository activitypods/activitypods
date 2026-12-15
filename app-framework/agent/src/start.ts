import path from 'node:path';
import express from 'express';
import { ServiceBroker, type BrokerOptions } from 'moleculer';
import { createProxyMiddleware } from 'http-proxy-middleware';
import { CLIENT_DOCUMENT } from '@activitypods/app-manifest';
import AgentService from './services/agent.ts';
import ClientDocumentsService from './services/client-documents.ts';
import ApiService from './services/api.ts';
import PodResourcesService from './services/pod-resources.ts';
import PodContainersService from './services/pod-containers.ts';
import PodCollectionsService from './services/pod-collections.ts';
import PodOutboxService from './services/pod-outbox.ts';
import PodNotificationsService from './services/pod-notifications.ts';
import PodPermissionsService from './services/pod-permissions.ts';
import PodWacGroupsService from './services/pod-wac-groups.ts';
import RegistrationsService from './services/registrations.ts';
import PodWatcherService from './services/pod-watcher.ts';
import TimerService from './services/timer.ts';
import NodeinfoService from './services/nodeinfo.ts';
import { verifySignature } from './signature.ts';

export interface AgentOptions {
  // Where the agent key, the configuration, the registrations, the timers and the jobs to retry are kept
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
  broker.createService({
    name: 'client-documents',
    mixins: [ClientDocumentsService],
    settings: { manifestPath, publicUrl }
  });
  const api = broker.createService(ApiService);
  broker.createService(PodResourcesService);
  broker.createService(PodContainersService);
  broker.createService(PodCollectionsService);
  broker.createService(PodOutboxService);
  broker.createService(PodNotificationsService);
  broker.createService(PodPermissionsService);
  broker.createService(PodWacGroupsService);
  broker.createService(RegistrationsService);
  broker.createService(PodWatcherService);
  broker.createService(TimerService);
  broker.createService(NodeinfoService);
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

  app.get(['/.well-known/nodeinfo', '/nodeinfo/2.1'], async (req, res, next) => {
    try {
      const action = req.path === '/nodeinfo/2.1' ? 'nodeinfo.get' : 'nodeinfo.getLinks';
      res.set('Access-Control-Allow-Origin', '*');
      res.json(await broker.call(action));
    } catch (e) {
      next(e);
    }
  });

  // Pod providers send the activities about the registrations of the app
  app.post('/inbox', express.raw({ type: () => true, limit: '1mb' }), async (req, res, next) => {
    let signer: string;
    try {
      signer = await verifySignature({
        method: req.method,
        path: req.originalUrl,
        headers: req.headers,
        body: Buffer.isBuffer(req.body) ? req.body : undefined
      });
    } catch (e) {
      return res.status(401).json({ message: (e as Error).message });
    }
    try {
      const activity = JSON.parse(req.body.toString());
      await broker.call('registrations.receive', { activity, signer });
      res.sendStatus(202);
    } catch (e) {
      next(e);
    }
  });

  // Solid notifications of the watched inboxes and outboxes
  app.post('/.webhooks/:id', express.json({ type: () => true }), async (req, res, next) => {
    try {
      const known = await broker.call('pod-watcher.processWebhook', { id: req.params.id, notification: req.body });
      res.sendStatus(known ? 200 : 404);
    } catch (e) {
      next(e);
    }
  });

  app.use(api.express());
  // moleculer-web rewrites req.url before handing over unmatched requests
  app.use((req, res, next) => (req.originalUrl.startsWith('/api/') ? res.sendStatus(404) : next()));

  const server = app.listen(port, () => {
    broker.logger.info(`Listening on ${publicUrl}`);
    // The Pod providers can now fetch the client ID to check the signature of the agent
    broker.broadcastLocal('agent.listening');
  });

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
