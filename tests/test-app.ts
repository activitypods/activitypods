import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { generateKeyPairSync } from 'node:crypto';
import { CLIENT_DOCUMENT, generateDocuments, parseManifest } from '../app-framework/app-manifest/src/index.ts';
import { signedFetch, verifySignature } from '../app-framework/agent/src/signature.ts';
import { startAgent } from '../app-framework/agent/src/start.ts';

const SECURITY_CONTEXT = {
  sec: 'https://w3id.org/security#',
  publicKey: { '@id': 'sec:publicKey', '@type': '@id' },
  owner: { '@id': 'sec:owner', '@type': '@id' },
  publicKeyPem: 'sec:publicKeyPem'
};

const INBOX_CONTEXT = { inbox: { '@id': 'http://www.w3.org/ns/ldp#inbox', '@type': '@id' } };

/**
 * An app which only serves its client ID document and access needs, and signs its requests.
 * It keeps the activities received in its inbox (if it has one) and the other POST requests (webhooks)
 */
const startTestApp = async ({ port, manifest, inbox = false }: { port: number; manifest: any; inbox?: boolean }) => {
  const baseUrl = `http://localhost:${port}/`;
  const clientId = new URL(CLIENT_DOCUMENT, baseUrl).href;
  const keyId = `${clientId}#main-key`;
  const inboxUri = new URL('inbox', baseUrl).href;

  const { publicKey, privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
  });

  let documents: Record<string, any>;
  const setManifest = (newManifest: any) => {
    documents = generateDocuments(parseManifest(JSON.stringify(newManifest)), baseUrl);
    const clientDocument = documents[CLIENT_DOCUMENT];
    documents[CLIENT_DOCUMENT] = {
      ...clientDocument,
      '@context': [...clientDocument['@context'], SECURITY_CONTEXT, ...(inbox ? [INBOX_CONTEXT] : [])],
      ...(inbox && { inbox: inboxUri }),
      publicKey: { id: keyId, owner: clientId, publicKeyPem: publicKey }
    };
  };
  setManifest(manifest);

  const received: any[] = [];
  const notifications: { path: string; body: any }[] = [];

  const server = http.createServer(async (req, res) => {
    const path = req.url!.slice(1);
    if (req.method === 'GET' && documents[path]) {
      res.writeHead(200, { 'Content-Type': 'application/ld+json' });
      res.end(JSON.stringify(documents[path]));
    } else if (req.method === 'POST') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = Buffer.concat(chunks);
      if (!inbox || path !== 'inbox') {
        notifications.push({ path: req.url!, body: JSON.parse(body.toString()) });
        res.writeHead(200);
        return res.end();
      }
      try {
        await verifySignature({ method: req.method, path: req.url!, headers: req.headers, body });
      } catch (e) {
        res.writeHead(401);
        return res.end((e as Error).message);
      }
      received.push(JSON.parse(body.toString()));
      res.writeHead(202);
      res.end();
    } else {
      res.writeHead(404);
      res.end();
    }
  });

  await new Promise<void>(resolve => server.listen(port, resolve));

  return {
    clientId,
    received,
    notifications,
    setManifest,
    // Without webId, the app acts in its own name
    fetch: (
      url: string,
      { webId, ...options }: { webId?: string; method?: string; headers?: any; body?: string } = {}
    ) => signedFetch(url, { ...options, onBehalfOf: webId }, { keyId, privateKeyPem: privateKey }),
    stop: () =>
      new Promise(resolve => {
        server.close(resolve);
        server.closeAllConnections();
      })
  };
};

/**
 * An app backend built with @activitypods/agent, with its data in a temporary directory
 */
export const startTestAgent = async ({ port, manifest }: { port: number; manifest: any }) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'agent-'));
  const manifestPath = path.join(dataDir, 'app-manifest.json');
  await writeFile(manifestPath, JSON.stringify(manifest));

  const { broker, server } = await startAgent({
    dataDir,
    manifestPath,
    frontendDir: dataDir,
    publicUrl: `http://localhost:${port}/`,
    port,
    production: true,
    brokerOptions: { logger: false }
  });
  // The Pod provider must be able to fetch the client ID document
  if (!server.listening) await once(server, 'listening');

  return {
    broker,
    clientId: await broker.call('agent.getClientId'),
    call: (actionName: string, params?: any) => broker.call(actionName, params),
    stop: async () => {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
      await broker.stop();
      await rm(dataDir, { recursive: true, force: true });
    }
  };
};

export default startTestApp;
