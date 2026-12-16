import urlJoin from 'url-join';
import { ControlledContainerMixin, arrayOf, isObject } from '@semapps/ldp';
import { ACTIVITY_TYPES, OBJECT_TYPES, PUBLIC_URI, ActivitiesHandlerMixin } from '@semapps/activitypub';
import * as CONFIG from '../../config/config.ts';
import { ServiceSchema } from 'moleculer';

const ContactsMessageSchema = {
  name: 'contacts.message' as const,
  // @ts-expect-error TS(2322): Type '{ settings: { path: null; acceptedTypes: nul... Remove this comment to see the full error message
  mixins: [ControlledContainerMixin, ActivitiesHandlerMixin],
  settings: {
    acceptedTypes: ['as:Note'],
    shapeTreeUri: urlJoin(CONFIG.SHAPE_REPOSITORY_URL, 'shapetrees/as/Note'),
    permissions: {},
    newResourcesPermissions: {},
    typeIndex: 'public'
  },
  activities: {
    createNote: {
      match: {
        type: ACTIVITY_TYPES.CREATE,
        object: {
          type: OBJECT_TYPES.NOTE
        }
      },
      async onEmit(ctx: any, activity: any, emitterUri: any) {
        // Share the profile with the recipients who are not contacts, so they know who writes to them
        const emitter = await ctx.call('activitypub.actor.get', { actorUri: emitterUri });
        for (let targetUri of arrayOf(activity.to)) {
          if (targetUri === PUBLIC_URI) continue;
          const isContact = await ctx.call('activitypub.collection.includes', {
            collectionUri: emitter['apods:contacts'],
            itemUri: targetUri
          });
          if (isContact) continue;
          // The recipients may also be collections (e.g. the followers)
          const target = await ctx.call('activitypub.actor.get', { actorUri: targetUri }).catch(() => undefined);
          if (!target?.inbox) continue;

          await ctx.call('social-agent-registrations.createOrUpdate', { agentUri: targetUri, podWebId: emitterUri });
          await ctx.call('access-authorizations.addForSingleResource', {
            resourceUri: emitter.url,
            grantee: targetUri,
            accessModes: ['acl:Read']
          });
        }
      },
      async onReceive(ctx: any, activity: any, recipientUri: any) {
        // For now, only send notification for direct messages (not sent through followers list, nor CCed)
        // Otherwise we may get dozens of messages from Mastodon actors, which should be read on Mastopod feed
        if (arrayOf(activity.to).includes(recipientUri)) {
          // An app may point to where the message should be read with a `Link` in the object's `url`
          // (e.g. a comment on a resource); otherwise, link to the emitter in the contacts list.
          const link = arrayOf(activity.object.url).find(
            (url: any) => isObject(url) && typeof url.href === 'string' && /^https?:\/\//.test(url.href)
          );
          return await ctx.call('mail-notifications.notify', {
            template: {
              title: {
                en: `{{#if activity.object.summary}}{{{activity.object.summary}}}{{else}}{{#if emitterProfile.vcard:given-name}}{{{emitterProfile.vcard:given-name}}}{{else}}{{#if emitter.name}}{{{emitter.name}}}{{else}}{{{emitter.preferredUsername}}}{{/if}}{{/if}} sent you a message{{/if}}`,
                fr: `{{#if activity.object.summary}}{{{activity.object.summary}}}{{else}}{{#if emitterProfile.vcard:given-name}}{{{emitterProfile.vcard:given-name}}}{{else}}{{#if emitter.name}}{{{emitter.name}}}{{else}}{{{emitter.preferredUsername}}}{{/if}}{{/if}} vous a envoyé un message{{/if}}`
              },
              content: '{{removeHtmlTags activity.object.content}}',
              actions: [
                link
                  ? {
                      caption: '{{#if link.name}}{{{link.name}}}{{else}}{{{link.href}}}{{/if}}',
                      link: '{{{link.href}}}'
                    }
                  : {
                      caption: {
                        en: 'Reply',
                        fr: 'Répondre'
                      },
                      link: '/network/{{encodeUri emitter.id}}'
                    }
              ]
            },
            recipientUri,
            activity,
            link,
            context: activity.object.id
          });
        }
      }
    }
  }
} satisfies ServiceSchema;

export default ContactsMessageSchema;

declare global {
  export namespace Moleculer {
    export interface AllServices {
      [ContactsMessageSchema.name]: typeof ContactsMessageSchema;
    }
  }
}
