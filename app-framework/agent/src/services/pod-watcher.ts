import { randomUUID } from 'node:crypto';
import { Errors, type Context, type ServiceSchema } from 'moleculer';
import { createQueue, createStore } from '../redis.ts';
import { arrayOf, compact, getId } from '../jsonld.ts';
import { compareMatchers, matchActivity, type Matcher } from '../match-activity.ts';
import type { Registration } from './registrations.ts';

const NOTIFY = 'http://www.w3.org/ns/solid/notifications#';
const NOTIFY_CONTEXT = { notify: NOTIFY };
const STORAGE_DESCRIPTION = 'http://www.w3.org/ns/solid/terms#storageDescription';

// The special right needed to watch each box
const BOXES = { inbox: 'apods:ReadInbox', outbox: 'apods:ReadOutbox' } as const;
export type Box = keyof typeof BOXES;

export interface Listener {
  // Also the last part of the webhook URL
  id: string;
  webId: string;
  box: Box;
  topic: string;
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

// Watches the inboxes and outboxes of the storages which registered the app with the special rights,
// through Solid webhook channels, and passes their new activities to the handlers
const PodWatcherService: ServiceSchema = {
  name: 'pod-watcher',
  settings: {
    // Lost channels (for example deleted by the Pod provider after an error of the webhook) are created again
    checkInterval: 60 * 60_000
  },
  dependencies: ['agent', 'registrations', 'pod-resources'],
  started() {
    this.handlers = [] as Handler[];
    this.locks = new Map<string, Promise<void>>();
    this.store = createStore<Listener>('listeners', this.broker.metadata);
    // The activities are fetched and matched first, then each matching handler is called in its own job
    this.activitiesQueue = createQueue<{ listenerId: string; object: any }>(
      'activities',
      this.broker.metadata,
      job => this.dispatch(job.id, job.data.listenerId, job.data.object),
      {
        logger: this.logger,
        defaultJobOptions: { attempts: 5, backoff: { type: 'exponential', delay: 10_000 } }
      }
    );
    this.handlersQueue = createQueue<HandlerJob>(
      'handlers',
      this.broker.metadata,
      ({ data: { actionName, ...params } }) => this.broker.call(actionName, params),
      {
        logger: this.logger,
        defaultJobOptions: {
          attempts: 5,
          backoff: { type: 'exponential', delay: 30_000 },
          // Kept for a while, so that a handler is not called again if the activity is matched again
          removeOnComplete: { age: 24 * 60 * 60 }
        }
      }
    );
  },
  async stopped() {
    clearInterval(this.interval);
    await Promise.allSettled(this.locks.values());
    await this.activitiesQueue?.close();
    await this.handlersQueue?.close();
    await this.store?.close();
  },
  events: {
    // The Pod providers check the signature of the agent, so its client ID must be served.
    // All the services are started by then, so the handlers are known.
    'agent.listening'() {
      this.activitiesQueue.run();
      this.handlersQueue.run();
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
    async 'app.unregistered'(ctx: Context<Registration>) {
      for (const listener of await this.listenersOf(ctx.params.webId)) await this.store.delete(listener.id);
    }
  },
  methods: {
    async listenersOf(webId: string): Promise<Listener[]> {
      return (await this.store.list()).filter((listener: Listener) => listener.webId === webId);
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
      const listeners: Listener[] = await this.listenersOf(webId);
      for (const box of Object.keys(BOXES) as Box[]) {
        const listener = listeners.find(l => l.box === box);
        if (!specialRights.includes(BOXES[box])) {
          if (listener) await this.unsubscribe(listener);
        } else if (!listener || !(await this.channelExists(listener))) {
          if (listener) await this.store.delete(listener.id);
          await this.subscribe(webId, box);
        }
      }
    },
    async checkAll() {
      try {
        const registrations: Registration[] = await this.broker.call('registrations.list');
        await Promise.all(registrations.map(registration => this.sync(registration)));
        const webIds = registrations.map(registration => registration.webId);
        for (const listener of await this.store.list()) {
          if (!webIds.includes(listener.webId)) await this.store.delete(listener.id);
        }
      } catch (e) {
        this.logger.warn(`Could not check the listeners: ${(e as Error).message}`);
      }
    },
    async channelExists(listener: Listener) {
      if (!listener.channelUri) return false;
      const res: any = await this.broker.call('agent.fetch', {
        url: listener.channelUri,
        headers: { Accept: 'application/ld+json' }
      });
      if (res.status === 404 || res.status === 410) return false;
      // Not created again on another error, as it may be temporary
      if (!res.ok) throw new Error(`Could not check the channel ${listener.channelUri} (${res.status})`);
      return true;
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
    async subscribe(webId: string, box: Box) {
      const actor: any = await this.broker.call('agent.getActor', { webId });
      if (!actor[box]) throw new Error(`${webId} has no ${box}`);
      const subscriptionUri = await this.findWebhookSubscription(actor[box]);

      const listener: Listener = { id: randomUUID(), webId, box, topic: actor[box] };
      // Saved before the channel is created, as the webhook may be called right away
      await this.store.set(listener.id, listener);

      const res: any = await this.broker.call('agent.fetch', {
        url: subscriptionUri,
        method: 'POST',
        headers: { 'Content-Type': 'application/ld+json', Accept: 'application/ld+json' },
        body: {
          '@context': NOTIFY_CONTEXT,
          '@type': 'notify:WebhookChannel2023',
          'notify:topic': listener.topic,
          'notify:sendTo': new URL(`.webhooks/${listener.id}`, this.broker.metadata.publicUrl).href
        }
      });
      if (!res.ok || !getId(res.body)) {
        await this.store.delete(listener.id);
        throw new Error(`Could not create a channel for ${listener.topic} (${res.status})`);
      }
      await this.store.set(listener.id, { ...listener, channelUri: getId(res.body) });
      this.logger.info(`Watching the ${box} of ${webId}`);
    },
    async unsubscribe(listener: Listener) {
      if (listener.channelUri) await this.broker.call('agent.fetch', { url: listener.channelUri, method: 'DELETE' });
      await this.store.delete(listener.id);
      this.logger.info(`Not watching the ${listener.box} of ${listener.webId} anymore`);
    },
    async dispatch(jobId: string, listenerId: string, object: any) {
      const listener: Listener | undefined = await this.store.get(listenerId);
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

      for (const [index, handler] of (this.handlers as Handler[]).entries()) {
        if (!handler.boxTypes.includes(listener.box)) continue;
        const { match, dereferencedActivity } = await matchActivity(handler.matcher, activity, fetcher);
        if (match) {
          await this.handlersQueue.add(
            handler.key,
            {
              actionName: handler.actionName,
              key: handler.key,
              boxType: listener.box,
              dereferencedActivity,
              webId: listener.webId
            },
            { jobId: `${jobId}-${index}` }
          );
        }
      }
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
      const listener: Listener | undefined = await this.store.get(id);
      if (!listener) return false;
      if (arrayOf(notification?.type ?? notification?.['@type']).includes('Add') && notification.object) {
        await this.activitiesQueue.add('Add', { listenerId: id, object: notification.object });
      }
      return true;
    },
    listListeners() {
      return this.store.list();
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
