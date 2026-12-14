import { Errors, type Context, type ServiceSchema } from 'moleculer';
import { createQueue } from '../jobs.ts';
import { arrayOf, compact, getId } from '../jsonld.ts';
import { compareMatchers, matchActivity, type Matcher } from '../match-activity.ts';
import type { Registration } from './registrations.ts';

const NOTIFY = 'http://www.w3.org/ns/solid/notifications#';
const NOTIFY_CONTEXT = { notify: NOTIFY };
const STORAGE_DESCRIPTION = 'http://www.w3.org/ns/solid/terms#storageDescription';
// Channels checked at the same time, so as not to overload the Pod providers
const CONCURRENCY = 5;

// The special right needed to watch each box
const BOXES = { inbox: 'apods:ReadInbox', outbox: 'apods:ReadOutbox' } as const;
export type Box = keyof typeof BOXES;

export interface Listener {
  // Also the last part of the webhook URL. Computed from the WebID and the box, so it doesn't change on restart
  id: string;
  webId: string;
  box: Box;
  topic?: string;
  channelUri?: string;
}

interface HandlerJob {
  actionName: string;
  key: string;
  boxType: Box;
  dereferencedActivity: any;
  webId: string;
}

interface Handler {
  matcher: Matcher;
  actionName: string;
  boxTypes: Box[];
  key: string;
}

const getJson = async (url: string) => {
  const res = await fetch(url, { headers: { Accept: 'application/ld+json' } });
  if (!res.ok) throw new Error(`Could not fetch ${url} (${res.status})`);
  return res.json();
};

const getStorageDescriptionUri = (linkHeader: string | null, topic: string) => {
  for (const link of (linkHeader ?? '').split(/,\s*(?=<)/)) {
    const [, target, params] = link.match(/^<([^>]+)>(.*)$/) ?? [];
    if (target && params?.includes(`rel="${STORAGE_DESCRIPTION}"`)) return new URL(target, topic).href;
  }
  // As ActivityPods and the CSS
  return new URL('/.well-known/solid', topic).href;
};

const forEachLimited = async <T>(items: T[], limit: number, fn: (item: T) => Promise<unknown>) => {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: Math.min(limit, queue.length) }, async () => {
      while (queue.length > 0) await fn(queue.shift()!);
    })
  );
};

// Watches the inboxes and outboxes of the storages which registered the app with the special rights,
// through Solid webhook channels, and passes their new activities to the handlers.
// The listeners are kept in memory: on start, the channels are asked again to the Pod providers, which return
// the existing ones, or create them again if they were lost while the agent was stopped.
const PodWatcherService: ServiceSchema = {
  name: 'pod-watcher',
  settings: {
    checkInterval: 24 * 60 * 60_000
  },
  dependencies: ['agent', 'registrations', 'pod-resources'],
  started() {
    this.handlers = [] as Handler[];
    this.listeners = new Map<string, Listener>();
    this.locks = new Map<string, Promise<void>>();
    const { dataDir } = this.broker.metadata;
    // The activities are fetched and matched first, then each matching handler is called in its own job
    this.activitiesQueue = createQueue<{ listenerId: string; object: any }>(
      'activities',
      ({ listenerId, object }) => this.dispatch(listenerId, object),
      { dataDir, logger: this.logger, attempts: 5, backoff: 10_000 }
    );
    this.handlersQueue = createQueue<HandlerJob>(
      'handlers',
      ({ actionName, ...params }) => this.broker.call(actionName, params),
      { dataDir, logger: this.logger, attempts: 5, backoff: 30_000 }
    );
  },
  async stopped() {
    clearInterval(this.interval);
    await Promise.allSettled(this.locks.values());
    await this.activitiesQueue?.close();
    await this.handlersQueue?.close();
  },
  events: {
    // The Pod providers check the signature of the agent, so its client ID must be served.
    // All the services are started by then, so the handlers are known.
    async 'agent.listening'() {
      this.ready = this.loadListeners();
      await this.ready;
      await this.activitiesQueue.run();
      await this.handlersQueue.run();
      this.checkAll();
      this.interval = setInterval(() => this.checkAll(), this.settings.checkInterval);
    },
    'app.registered'(ctx: Context<Registration>) {
      return this.sync(ctx.params);
    },
    'app.upgraded'(ctx: Context<Registration>) {
      return this.sync(ctx.params);
    },
    // The Pod provider deletes the channels of the app itself
    'app.unregistered'(ctx: Context<Registration>) {
      for (const listener of this.listenersOf(ctx.params.webId)) this.listeners.delete(listener.id);
    }
  },
  methods: {
    getListenerId(webId: string, box: Box): Promise<string> {
      return this.broker.call('agent.hmac', { value: `${box} ${webId}` });
    },
    listenersOf(webId: string): Listener[] {
      return [...this.listeners.values()].filter((listener: Listener) => listener.webId === webId);
    },
    // So that the webhooks called before the channels are checked are recognized
    async loadListeners() {
      const registrations: Registration[] = await this.broker.call('registrations.list');
      for (const { webId, specialRights } of registrations) {
        for (const box of Object.keys(BOXES) as Box[]) {
          if (!specialRights.includes(BOXES[box])) continue;
          const id = await this.getListenerId(webId, box);
          if (!this.listeners.has(id)) this.listeners.set(id, { id, webId, box });
        }
      }
    },
    // One synchronization at a time for a storage
    sync(registration: Registration) {
      const { webId } = registration;
      const next = (this.locks.get(webId) ?? Promise.resolve())
        .then(() => this.syncListeners(registration))
        .catch((e: Error) => this.logger.warn(`Could not watch ${webId}: ${e.message}`));
      this.locks.set(webId, next);
      next.finally(() => {
        if (this.locks.get(webId) === next) this.locks.delete(webId);
      });
      return next;
    },
    async syncListeners({ webId, specialRights }: Registration) {
      for (const box of Object.keys(BOXES) as Box[]) {
        if (specialRights.includes(BOXES[box])) {
          await this.subscribe(webId, box);
        } else {
          const listener = this.listeners.get(await this.getListenerId(webId, box));
          if (listener) await this.unsubscribe(listener);
        }
      }
    },
    async checkAll() {
      try {
        const registrations: Registration[] = await this.broker.call('registrations.list');
        const webIds = registrations.map(registration => registration.webId);
        for (const listener of [...this.listeners.values()]) {
          if (!webIds.includes(listener.webId)) this.listeners.delete(listener.id);
        }
        await forEachLimited(registrations, CONCURRENCY, registration => this.sync(registration));
      } catch (e) {
        this.logger.warn(`Could not check the listeners: ${(e as Error).message}`);
      }
    },
    async findWebhookSubscription(topic: string): Promise<string> {
      const head = await fetch(topic, { method: 'HEAD' });
      const description = await compact(
        await getJson(getStorageDescriptionUri(head.headers.get('link'), topic)),
        NOTIFY_CONTEXT
      );
      for (const entry of arrayOf(description['notify:subscription'])) {
        // A reference compacts to a node with only an @id
        const subscription =
          Object.keys(entry).length > 1 ? entry : await compact(await getJson(getId(entry)!), NOTIFY_CONTEXT);
        // The IRIs of the notify namespace are compacted too
        if (
          ['notify:WebhookChannel2023', `${NOTIFY}WebhookChannel2023`].includes(
            getId(subscription['notify:channelType'])!
          )
        )
          return getId(subscription)!;
      }
      throw new Error(`No webhook channel for ${topic}`);
    },
    // The Pod provider returns the existing channel if there is one
    async subscribe(webId: string, box: Box) {
      const id = await this.getListenerId(webId, box);
      // Kept before the channel is created, as the webhook may be called right away
      const listener: Listener = { ...this.listeners.get(id), id, webId, box };
      this.listeners.set(id, listener);

      const actor: any = await this.broker.call('agent.getActor', { webId });
      if (!actor[box]) throw new Error(`${webId} has no ${box}`);
      listener.topic = actor[box];
      const subscriptionUri = await this.findWebhookSubscription(listener.topic);

      const res: any = await this.broker.call('agent.fetch', {
        url: subscriptionUri,
        method: 'POST',
        headers: { 'Content-Type': 'application/ld+json', Accept: 'application/ld+json' },
        body: {
          '@context': NOTIFY_CONTEXT,
          '@type': 'notify:WebhookChannel2023',
          'notify:topic': listener.topic,
          'notify:sendTo': new URL(`.webhooks/${id}`, this.broker.metadata.publicUrl).href
        }
      });
      if (!res.ok || !getId(res.body)) {
        throw new Error(`Could not create a channel for ${listener.topic} (${res.status})`);
      }
      if (listener.channelUri !== getId(res.body)) this.logger.info(`Watching the ${box} of ${webId}`);
      listener.channelUri = getId(res.body);
    },
    async unsubscribe(listener: Listener) {
      if (listener.channelUri) await this.broker.call('agent.fetch', { url: listener.channelUri, method: 'DELETE' });
      this.listeners.delete(listener.id);
      this.logger.info(`Not watching the ${listener.box} of ${listener.webId} anymore`);
    },
    async dispatch(listenerId: string, object: any) {
      const listener: Listener | undefined = this.listeners.get(listenerId);
      if (!listener) return;

      // Read on behalf of the owner of the box, through their proxy if the activity is on another server
      const fetcher = async (resourceUri: string) => {
        try {
          return await this.broker.call('pod-resources.get', { resourceUri, webId: listener.webId });
        } catch {
          return false;
        }
      };
      // Some activities cannot be fetched (for example the Accept of Mastodon): they are given whole
      const activity = typeof object === 'string' ? await fetcher(object) : object;
      if (!activity)
        throw new Error(`Could not fetch the activity ${object} of the ${listener.box} of ${listener.webId}`);

      // All handlers are matched before any is called, so that a retry doesn't call a handler twice
      const jobs: HandlerJob[] = [];
      for (const handler of this.handlers as Handler[]) {
        if (!handler.boxTypes.includes(listener.box)) continue;
        const { match, dereferencedActivity } = await matchActivity(handler.matcher, activity, fetcher);
        if (match) {
          jobs.push({
            actionName: handler.actionName,
            key: handler.key,
            boxType: listener.box,
            dereferencedActivity,
            webId: listener.webId
          });
        }
      }
      for (const job of jobs) this.handlersQueue.add(job);
    }
  },
  actions: {
    watch(ctx) {
      const { matcher, actionName, boxTypes, key } = ctx.params;
      this.handlers.push({ matcher, actionName, boxTypes, key });
      this.handlers.sort((a: Handler, b: Handler) => compareMatchers(a.matcher, b.matcher));
    },
    // Returns false if the webhook is unknown, so that the Pod provider deletes the channel
    async processWebhook(ctx) {
      const { id, notification } = ctx.params;
      await this.ready;
      if (!this.listeners.has(id)) return false;
      if (arrayOf(notification?.type ?? notification?.['@type']).includes('Add') && notification.object) {
        this.activitiesQueue.add({ listenerId: id, object: notification.object });
      }
      return true;
    },
    listListeners() {
      return [...this.listeners.values()];
    },
    // To check right away, for example after a channel was lost
    async check(ctx) {
      const registration: Registration | null = await ctx.call('registrations.get', { webId: ctx.params.webId });
      if (!registration) throw new Errors.MoleculerClientError('Not registered', 404, 'NOT_FOUND');
      await this.sync(registration);
      return this.listenersOf(registration.webId);
    }
  }
};

export default PodWatcherService;
