import { randomUUID } from 'node:crypto';
import Handlebars from 'handlebars';
import { UnrecoverableError } from 'bullmq';
import type { Context, ServiceSchema } from 'moleculer';
import { arrayOf } from '../jsonld.ts';
import { createQueue } from '../redis.ts';

const NOTIFICATION_CONTEXT = ['https://www.w3.org/ns/activitystreams', { apods: 'http://activitypods.org/ns/core#' }];

export interface NotificationAction {
  caption: string;
  link: string;
}

// Notifications sent to the inbox of the users, who receive them by email
const PodNotificationsService: ServiceSchema = {
  name: 'pod-notifications',
  settings: {
    // Additional Handlebars helpers
    helpers: {}
  },
  dependencies: ['agent', 'pod-resources'],
  created() {
    this.handlebars = Handlebars.create();
    this.handlebars.registerHelper('encodeUri', (uri: string) => encodeURIComponent(uri));
    for (const [name, fn] of Object.entries(this.settings.helpers)) this.handlebars.registerHelper(name, fn);
  },
  started() {
    this.queue = createQueue<Record<string, any>>(
      'notifications',
      this.broker.metadata,
      job => this.broker.call('pod-notifications.deliver', job.data),
      {
        logger: this.logger,
        // Tried again during about a day
        defaultJobOptions: { attempts: 10, backoff: { type: 'exponential', delay: 60_000 } }
      }
    );
  },
  async stopped() {
    await this.queue?.close();
  },
  events: {
    'agent.listening'() {
      this.queue.run();
    }
  },
  methods: {
    render(template: any, params: Record<string, any>, locale: string): any {
      if (typeof template === 'string') return this.handlebars.compile(template)(params);
      if (Array.isArray(template)) return template.map(item => this.render(item, params, locale));
      if (template && typeof template === 'object') {
        // An object with only locales as keys is a translated string
        if (Object.keys(template).every(key => /^[a-z]{2}(-[A-Z]{2})?$/.test(key))) {
          const translation = template[locale] ?? template.en ?? Object.values(template)[0];
          return this.render(translation, params, locale);
        }
        return Object.fromEntries(
          Object.entries(template).map(([key, value]) => [key, this.render(value, params, locale)])
        );
      }
      return template;
    },
    async getEmitter(ctx, emitterUri: string, recipientUri: string) {
      try {
        const emitter: any = await ctx.call('pod-resources.get', { resourceUri: emitterUri });
        let emitterProfile = {};
        if (emitter.url) {
          try {
            emitterProfile = await ctx.call('pod-resources.get', {
              resourceUri: emitter.url,
              webId: recipientUri
            });
          } catch {
            this.logger.warn(`Could not get the profile of ${emitterUri}`);
          }
        }
        return { emitter, emitterProfile };
      } catch {
        this.logger.warn(`Could not get ${emitterUri}`);
        return {};
      }
    }
  },
  actions: {
    render(ctx) {
      const { template, params = {}, locale = 'en' } = ctx.params;
      return this.render(template, params, locale);
    },
    // Either a template, translated in the language of the recipient, or a title, a content and actions.
    // The notification is sent in the background, and tried again if the Pod provider cannot be reached.
    async send(ctx) {
      await this.queue.add('notification', ctx.params);
    },
    async deliver(ctx: Context<Record<string, any>>) {
      const { recipientUri, template, activity, context, title, content, actions, ...rest } = ctx.params;
      const recipient: any = await ctx.call('agent.getActor', { webId: recipientUri });
      if (!recipient.inbox) throw new UnrecoverableError(`${recipientUri} has no inbox`);

      let notification: { title?: string; content?: string; actions?: NotificationAction[] } = {
        title,
        content,
        actions
      };
      if (template) {
        const params = {
          ...rest,
          activity,
          ...(activity && (await this.getEmitter(ctx, activity.actor, recipientUri)))
        };
        notification = this.render(template, params, recipient.locale ?? 'en');
      }

      const { publicUrl } = this.broker.metadata;
      const res: any = await ctx.call('agent.fetch', {
        url: recipient.inbox,
        method: 'POST',
        headers: { 'Content-Type': 'application/ld+json' },
        body: {
          '@context': NOTIFICATION_CONTEXT,
          // With a fragment, the Pod provider does not store the notification, which could not be fetched
          id: new URL(`notifications#${randomUUID()}`, publicUrl).href,
          type: ['Note', 'apods:Notification'],
          actor: await ctx.call('agent.getClientId'),
          to: recipientUri,
          name: notification.title,
          content: notification.content,
          url: arrayOf(notification.actions).map((action: NotificationAction) => ({
            type: 'Link',
            name: action.caption,
            href: new URL(action.link, publicUrl).href
          })),
          context
        }
      });
      if (!res.ok) {
        const message = `Could not notify ${recipientUri} (${res.status})`;
        // A refusal will not change
        if (res.status >= 400 && res.status < 500 && ![408, 429].includes(res.status)) {
          throw new UnrecoverableError(message);
        }
        throw new Error(message);
      }
    }
  }
};

export default PodNotificationsService;
