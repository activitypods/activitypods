import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHmac, createPublicKey, generateKeyPairSync } from 'node:crypto';
import path from 'node:path';
import type { ServiceSchema } from 'moleculer';
import { signedFetch, type SignedFetchOptions } from '../signature.ts';
import { compact, getId } from '../jsonld.ts';

const ACTOR_CONTEXT = {
  pim: 'http://www.w3.org/ns/pim/space#',
  as: 'https://www.w3.org/ns/activitystreams#',
  ldp: 'http://www.w3.org/ns/ldp#',
  schema: 'http://schema.org/'
};

export interface ActorInfo {
  storageUri?: string;
  proxyUrl?: string;
  inbox?: string;
  outbox?: string;
  locale?: string;
}
const ACTOR_CACHE = 10 * 60_000;

const parseResponse = async (res: Response) => {
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    // Not all responses are JSON
  }
  return { ok: res.ok, status: res.status, headers: Object.fromEntries(res.headers), body: json ?? text };
};

// The app acts in its own name, with a key published in its client ID document
const AgentService: ServiceSchema = {
  name: 'agent',
  settings: {
    dataDir: null,
    clientId: null
  },
  async started() {
    const { dataDir } = this.settings;
    await mkdir(dataDir, { recursive: true });

    const keyPath = path.join(dataDir, 'agent-key.pem');
    if (!existsSync(keyPath)) {
      const { privateKey } = generateKeyPairSync('rsa', {
        modulusLength: 2048,
        publicKeyEncoding: { type: 'spki', format: 'pem' },
        privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
      });
      await writeFile(keyPath, privateKey, { mode: 0o600 });
      this.logger.info(`New agent key generated in ${keyPath}`);
    }
    this.privateKey = await readFile(keyPath, 'utf8');
    this.publicKey = createPublicKey(this.privateKey).export({ type: 'spki', format: 'pem' });
  },
  actions: {
    getClientId() {
      return this.settings.clientId;
    },
    getPublicKey() {
      return this.publicKey;
    },
    // A value which cannot be guessed without the key of the agent, for example for the URLs of the webhooks
    hmac(ctx) {
      return createHmac('sha256', this.privateKey).update(ctx.params.value).digest('base64url');
    },
    getActor(ctx) {
      return this.readActor(ctx.params.webId);
    },
    // With a webId, the request is made on behalf of this user, and the resources out of their storage are fetched through their proxy,
    // unless proxy is false (ACLs and WAC groups of their Pod provider, for which the rights of the app must be checked)
    async fetch(ctx) {
      const { url, method = 'GET', headers = {}, body, webId, proxy = true } = ctx.params;
      const serializedBody = body && typeof body !== 'string' ? JSON.stringify(body) : body;

      if (webId && proxy) {
        const { storageUri, proxyUrl } = await this.readActor(webId);
        // The proxy refuses the resources under the WebID, as the Pod provider does
        if (!this.isUnder(url, webId) && !(storageUri && this.isUnder(url, storageUri))) {
          if (!proxyUrl) throw new Error(`${webId} has no proxy to fetch ${url}`);
          const form = new FormData();
          form.append('id', url);
          form.append('method', method);
          form.append('headers', JSON.stringify(headers));
          if (serializedBody) form.append('body', serializedBody);
          const request = new Request(proxyUrl, { method: 'POST', body: form });
          return this.signedFetch(proxyUrl, {
            method: 'POST',
            headers: { 'Content-Type': request.headers.get('content-type')! },
            body: new Uint8Array(await request.arrayBuffer()),
            onBehalfOf: webId
          });
        }
      }

      return this.signedFetch(url, { method, headers, body: serializedBody, onBehalfOf: webId });
    }
  },
  methods: {
    async signedFetch(url: string, options: SignedFetchOptions) {
      const res = await signedFetch(url, options, {
        keyId: `${this.settings.clientId}#main-key`,
        privateKeyPem: this.privateKey
      });
      return parseResponse(res);
    },
    // Not signed, as for the storages of groups (see PodFetcherMixin)
    async readActor(webId: string): Promise<ActorInfo> {
      this.actors ??= new Map();
      const cached = this.actors.get(webId);
      if (cached && Date.now() - cached.fetchedAt < ACTOR_CACHE) return cached.value;

      const res = await fetch(webId, { headers: { Accept: 'application/ld+json' } });
      if (!res.ok) throw new Error(`Could not fetch ${webId} (${res.status})`);
      const actor = await compact(await res.json(), ACTOR_CONTEXT);
      const language = [actor['schema:knowsLanguage']].flat()[0];
      const value: ActorInfo = {
        storageUri: getId(actor['pim:storage']),
        proxyUrl: getId(actor['as:endpoints']?.['as:proxyUrl']),
        inbox: getId(actor['ldp:inbox']),
        outbox: getId(actor['as:outbox']),
        locale: typeof language === 'string' ? language : language?.['@value']
      };
      this.actors.set(webId, { value, fetchedAt: Date.now() });
      return value;
    },
    isUnder(url: string, baseUri: string) {
      const root = baseUri.replace(/\/$/, '');
      return url === root || url.startsWith(`${root}/`);
    }
  }
};

export default AgentService;
