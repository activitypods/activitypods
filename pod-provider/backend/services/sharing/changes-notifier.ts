import { arrayOf, getDatasetFromUri, getWebIdFromUri } from '@semapps/ldp';
import { ACTIVITY_TYPES, PUBLIC_URI } from '@semapps/activitypub';
import { ServiceSchema } from 'moleculer';

// Post a Create, Update or Delete activity when a resource of a data registration changes, to the agents who can read it
// Posted even without recipients, as the applications of the Pod owner follow the outbox
const ChangesNotifierSchema = {
  name: 'changes-notifier' as const,
  dependencies: ['activitypub.outbox', 'sai.authorizer'],
  events: {
    'ldp.container.attached': {
      async handler(ctx) {
        const { containerUri, resourceUri, fromContainerPost } = ctx.params;
        if (!fromContainerPost || ctx.meta.skipObjectsWatcher) return;

        const { isDataRegistration } = await ctx.call('sai.authorizer.getDataRegistration', { uri: containerUri });
        if (!isDataRegistration) return;

        await this.notify(ctx, resourceUri, containerUri, {
          type: ACTIVITY_TYPES.CREATE,
          object: resourceUri,
          target: containerUri
        });
      }
    },
    'ldp.resource.updated': {
      async handler(ctx) {
        await this.notifyUpdate(ctx, ctx.params.resourceUri, ctx.params.dataset);
      }
    },
    'ldp.resource.patched': {
      async handler(ctx) {
        await this.notifyUpdate(ctx, ctx.params.resourceUri, ctx.params.dataset);
      }
    },
    'ldp.resource.deleted': {
      async handler(ctx) {
        const { resourceUri, containersUris, dataset } = ctx.params;
        if (ctx.meta.skipObjectsWatcher || !this.isLocal(resourceUri, dataset)) return;

        for (const containerUri of arrayOf(containersUris)) {
          const { isDataRegistration } = await ctx.call('sai.authorizer.getDataRegistration', { uri: containerUri });
          if (isDataRegistration) {
            await this.notify(ctx, resourceUri, containerUri, {
              type: ACTIVITY_TYPES.DELETE,
              object: resourceUri,
              target: containerUri
            });
            return;
          }
        }
      }
    }
  },
  methods: {
    // Ignore the copies of resources from other Pods
    isLocal(resourceUri: string, dataset: string) {
      return dataset === getDatasetFromUri(resourceUri);
    },
    async notifyUpdate(ctx, resourceUri: string, dataset: string) {
      if (ctx.meta.skipObjectsWatcher || !this.isLocal(resourceUri, dataset)) return;

      const { dataRegistrationUri } = await ctx.call('sai.authorizer.getDataRegistration', { uri: resourceUri });
      if (!dataRegistrationUri) return;

      await this.notify(ctx, resourceUri, dataRegistrationUri, {
        type: ACTIVITY_TYPES.UPDATE,
        object: resourceUri
      });
    },
    async notify(ctx, resourceUri: string, dataRegistrationUri: string, activity: any) {
      const podWebId = getWebIdFromUri(resourceUri);
      const actor = await ctx.call('activitypub.actor.get', { actorUri: podWebId, webId: 'system' });
      const recipients = await this.getRecipients(ctx, resourceUri, dataRegistrationUri, actor);

      await ctx.call(
        'activitypub.outbox.post',
        {
          collectionUri: actor.outbox,
          '@context': 'https://www.w3.org/ns/activitystreams',
          ...activity,
          bto: recipients.length > 0 ? recipients : undefined
        },
        { meta: { webId: podWebId, dataset: getDatasetFromUri(podWebId), doNotProcessObject: true } }
      );
    },
    async getRecipients(ctx, resourceUri: string, dataRegistrationUri: string, actor: any) {
      const recipients: string[] = await ctx.call('sai.authorizer.getGrantees', { resourceUri, dataRegistrationUri });

      // The contacts keep a copy of the profile (until they get it through a role)
      if (actor.url === resourceUri && actor['apods:contacts']) {
        const contacts = await ctx.call('activitypub.collection.get', {
          resourceUri: actor['apods:contacts'],
          webId: 'system'
        });
        recipients.push(...arrayOf(contacts.items));
      }

      const isPublic = recipients.includes(PUBLIC_URI);
      const agents = [...new Set(recipients)].filter(uri => uri !== actor.id && uri !== PUBLIC_URI);
      return isPublic ? [...agents, actor.followers, PUBLIC_URI] : agents;
    }
  }
} satisfies ServiceSchema;

export default ChangesNotifierSchema;

declare global {
  export namespace Moleculer {
    export interface AllServices {
      [ChangesNotifierSchema.name]: typeof ChangesNotifierSchema;
    }
  }
}
