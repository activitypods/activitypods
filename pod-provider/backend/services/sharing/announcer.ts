import path from 'path';
import urlJoin from 'url-join';
import { arrayOf, getDatasetFromUri } from '@semapps/ldp';
import { ACTIVITY_TYPES, ActivitiesHandlerMixin } from '@semapps/activitypub';
import { MIME_TYPES } from '@semapps/mime-types';
import matchActivity from '@semapps/activitypub/utils/matchActivity';
// @ts-expect-error TS(7016): Could not find a declaration file for module 'mole... Remove this comment to see the full error message
import QueueService from 'moleculer-bull';
import { ServiceSchema } from 'moleculer';
import * as CONFIG from '../../config/config.ts';

// The authorizations of each recipient are generated in a job of their own, so that sharing with
// many people doesn't block the sharer's request, and that a failure for one recipient is retried
// without affecting the others. Try again after 1 minute and until ~17 hours later.
const authorizationJobOptions = {
  attempts: 10,
  backoff: { type: 'exponential', delay: 60000 },
  // A job that never settles would block the whole queue (one job at a time)
  timeout: 5 * 60 * 1000,
  // Bull 3 only accepts a boolean or a number here
  removeOnComplete: 10000,
  removeOnFail: 10000
};

const getAnnouncesGroupUri = (eventUri: any) => {
  const uri = new URL(eventUri);
  uri.pathname = path.join('/_groups', uri.pathname, '/announces');
  return uri.toString();
};

const getAnnouncersGroupUri = (eventUri: any) => {
  const uri = new URL(eventUri);
  uri.pathname = path.join('/_groups', uri.pathname, '/announcers');
  return uri.toString();
};

const AnnouncerSchema = {
  name: 'announcer' as const,
  mixins: CONFIG.QUEUE_SERVICE_URL
    ? [ActivitiesHandlerMixin, QueueService(CONFIG.QUEUE_SERVICE_URL)]
    : [ActivitiesHandlerMixin],
  settings: {
    announcesCollectionOptions: {
      path: '/announces',
      attachPredicate: 'http://activitypods.org/ns/core#announces',
      ordered: false,
      dereferenceItems: false,
      permissions: {}
    },
    announcersCollectionOptions: {
      path: '/announcers',
      attachPredicate: 'http://activitypods.org/ns/core#announcers',
      ordered: false,
      dereferenceItems: false,
      permissions: {}
    }
  },
  dependencies: ['activitypub.collections-registry'],
  actions: {
    giveRightsAfterAnnouncesCollectionCreate: {
      async handler(ctx) {
        const { objectUri } = ctx.params;

        const object = await ctx.call('ldp.resource.awaitCreateComplete', {
          resourceUri: objectUri,
          predicates: ['apods:announces']
        });

        const creator = await ctx.call('activitypub.actor.get', { actorUri: object['dc:creator'] });

        const announcesGroupUri = getAnnouncesGroupUri(objectUri);
        const groupExist = await ctx.call('webacl.group.exist', { groupUri: announcesGroupUri, webId: 'system' });
        if (!groupExist) {
          await ctx.call('webacl.group.create', { groupUri: announcesGroupUri, webId: creator.id });
        }

        // Give read rights for the resource
        await ctx.call('webacl.resource.addRights', {
          resourceUri: objectUri,
          additionalRights: {
            group: {
              uri: announcesGroupUri,
              read: true
            }
          },
          webId: creator.id
        });
      }
    },

    giveRightsAfterAnnouncersCollectionCreate: {
      async handler(ctx) {
        const { objectUri } = ctx.params;

        const object = await ctx.call('ldp.resource.awaitCreateComplete', {
          resourceUri: objectUri,
          predicates: ['apods:announcers', 'apods:announces']
        });

        // Add the creator to the list of announcers
        await ctx.call('activitypub.collection.add', {
          collectionUri: object['apods:announcers'],
          item: object['dc:creator']
        });

        const announcersGroupUri = getAnnouncersGroupUri(objectUri);
        const groupExist = await ctx.call('webacl.group.exist', { groupUri: announcersGroupUri, webId: 'system' });
        if (!groupExist) {
          await ctx.call('webacl.group.create', { groupUri: announcersGroupUri, webId: object['dc:creator'] });
        }

        // Give read rights to announcers for the list of announces
        await ctx.call('webacl.resource.addRights', {
          resourceUri: object['apods:announces'],
          additionalRights: {
            group: {
              uri: announcersGroupUri,
              read: true
            }
          },
          webId: object['dc:creator']
        });
      }
    },

    removeFromAnnounces: {
      // Called when a grant is revoked, otherwise the announces WAC group still give read access
      async handler(ctx) {
        const { grant } = ctx.params;
        const grantee = grant['interop:grantee'];
        const dataOwner = grant['interop:dataOwner'];

        if (grant['interop:granteeType'] !== 'interop:SocialAgent') return;

        // Act as the data owner, so that the collections can be read
        const { webId: oldWebId, dataset: oldDataset } = ctx.meta;
        ctx.meta.webId = dataOwner;
        ctx.meta.dataset = getDatasetFromUri(dataOwner);

        try {
          for (const resourceUri of arrayOf(grant['interop:hasDataInstance'])) {
            const filters = {
              'http://www.w3.org/ns/solid/interop#grantee': grantee,
              'http://www.w3.org/ns/solid/interop#hasDataInstance': resourceUri
            };
            const grants = await ctx.call('access-grants.list', { filters, webId: dataOwner });
            const delegatedGrants = await ctx.call('delegated-access-grants.list', { filters, webId: dataOwner });
            if (arrayOf(grants['ldp:contains']).length > 0 || arrayOf(delegatedGrants['ldp:contains']).length > 0)
              continue;

            let resource;
            try {
              resource = await ctx.call('ldp.resource.get', {
                resourceUri,
                accept: MIME_TYPES.JSON,
                webId: 'system'
              });
            } catch (e) {
              continue; // The resource was deleted
            }

            for (const [collectionUri, groupUri] of [
              [resource['apods:announces'], getAnnouncesGroupUri(resourceUri)],
              [resource['apods:announcers'], getAnnouncersGroupUri(resourceUri)]
            ]) {
              if (
                collectionUri &&
                (await ctx.call('activitypub.collection.exist', { resourceUri: collectionUri, webId: 'system' }))
              ) {
                await ctx.call('activitypub.collection.remove', { collectionUri, item: grantee });
              }
              if (await ctx.call('webacl.group.exist', { groupUri, webId: 'system' })) {
                await ctx.call('webacl.group.removeMember', { groupUri, memberUri: grantee, webId: 'system' });
              }
            }
          }
        } finally {
          ctx.meta.webId = oldWebId;
          ctx.meta.dataset = oldDataset;
        }
      }
    },

    storeAnnouncedResource: {
      // Store locally the announced resource, and attach it to the containers of its types
      async handler(ctx) {
        const { resourceUri, recipientUri } = ctx.params;

        // Sometimes a recipient may be the original announcer
        // So ensure this is a remote resource before storing it locally
        if (!resourceUri.startsWith(urlJoin(recipientUri, '/'))) {
          // Get the latest version of the resource and store it locally
          const resource = await ctx.call('ldp.remote.store', {
            resourceUri,
            webId: recipientUri
          });

          const expandedTypes = await ctx.call('jsonld.parser.expandTypes', {
            types: resource['@type'] || resource.type
          });

          // Go through all the resource's types and attach it to the corresponding container
          for (const expandedType of expandedTypes) {
            let containersUris = await ctx.call('type-registrations.findContainersUris', {
              type: expandedType,
              webId: recipientUri
            });

            // If no container exist yet for this type, create it and register it in the TypeIndex
            if (containersUris.length === 0) {
              // Generate a path for the new container
              const containerPath = await ctx.call('ldp.container.getPath', { resourceType: expandedType });
              this.logger.debug(`Automatically generated the path ${containerPath} for resource type ${expandedType}`);

              // Create the container and attach it to its parent(s)
              const podUrl = await ctx.call('solid-storage.getUrl', { webId: recipientUri });
              containersUris[0] = urlJoin(podUrl, containerPath);
              await ctx.call('ldp.container.createAndAttach', { containerUri: containersUris[0], webId: recipientUri });

              // If the resource type is invalid, an error will be thrown here
              await ctx.call('type-registrations.register', {
                types: [expandedType],
                containerUri: containersUris[0],
                webId: recipientUri
              });
            }

            for (const containerUri of containersUris) {
              await ctx.call('ldp.container.attach', {
                containerUri,
                resourceUri,
                webId: recipientUri
              });
            }
          }
        }
      }
    },

    updateCollectionsOptions: {
      async handler(ctx) {
        const { dataset } = ctx.params;
        await ctx.call('activitypub.collections-registry.updateCollectionsOptions', {
          collection: this.settings.announcesCollectionOptions,
          dataset
        });
        await ctx.call('activitypub.collections-registry.updateCollectionsOptions', {
          collection: this.settings.announcersCollectionOptions,
          dataset
        });
      }
    }
  },
  activities: {
    announce: {
      async match(activity: any, fetcher: any) {
        const { match, dereferencedActivity } = await matchActivity(
          {
            type: ACTIVITY_TYPES.ANNOUNCE
          },
          activity,
          fetcher
        );
        return {
          // @ts-expect-error TS(2339): Property 'broker' does not exist on type '{ match(... Remove this comment to see the full error message
          match: match && !(await this.broker.call('activitypub.activity.isPublic', { activity })),
          dereferencedActivity
        };
      },
      async onEmit(ctx: any, activity: any, emitterUri: any) {
        const resourceUri = typeof activity.object === 'string' ? activity.object : activity.object.id;

        let resource = await ctx.call('ldp.resource.get', {
          resourceUri,
          accept: MIME_TYPES.JSON,
          webId: emitterUri
        });

        /**
         * CHECK PERMISSIONS
         */

        if (emitterUri !== resource['dc:creator']) {
          // The copy may have been stored before the announcers collection was attached (no Update is sent then)
          if (!resource['apods:announcers']) {
            await ctx.call('ldp.remote.store', { resourceUri, webId: emitterUri });
            resource = await ctx.call('ldp.resource.get', {
              resourceUri,
              accept: MIME_TYPES.JSON,
              webId: emitterUri
            });
          }

          if (!resource['apods:announcers']) {
            // @ts-expect-error TS(2339): Property 'logger' does not exist on type '{ match(... Remove this comment to see the full error message
            this.logger.warn(`No announcers collection attached to object ${resource.id}, skipping...`);
            return;
          }

          // Check if the emitter has a grant which allow delegation
          const isAnnouncer = await ctx.call('activitypub.collection.includes', {
            collectionUri: resource['apods:announcers'],
            itemUri: emitterUri
          });

          if (!isAnnouncer) {
            throw new Error(`Actor ${emitterUri} was not given permission to announce the object ${resource.id}`);
          }
        }

        // @ts-expect-error TS(2339): Property 'giveReadOnCreatorProfile' does not exist on type '{ match(... Remove this comment to see the full error message
        await this.giveReadOnCreatorProfile(resource);

        /**
         * CREATE AUTHORIZATIONS FOR AGENTS
         * This is the costly part (authorization, grant, social agent registration, activities), so it is done
         * in the background. Access to the resource is given synchronously below, through the announces group.
         */

        for (let grantee of arrayOf(activity.to)) {
          // @ts-expect-error TS(2339): Property 'queueAuthorization' does not exist on type '{ match(... Remove this comment to see the full error message
          await this.queueAuthorization(ctx, {
            resourceUri,
            grantee,
            emitterUri,
            delegationAllowed: !!activity['interop:delegationAllowed'],
            delegationLimit: activity['interop:delegationLimit']
          });
        }

        /**
         * CREATE ANNOUNCES COLLECTION AND ADD RECIPIENTS
         */

        // Skip this part if a delegation, will be done through the delegated-access-grants.issued event
        if (emitterUri === resource['dc:creator']) {
          const announcesCollectionUri = await ctx.call('activitypub.collections-registry.createAndAttachCollection', {
            objectUri: resourceUri,
            // @ts-expect-error TS(2339): Property 'settings' does not exist on type '{ matc... Remove this comment to see the full error message
            collection: this.settings.announcesCollectionOptions
          });

          // @ts-expect-error TS(2339): Property 'actions' does not exist on type '{ match... Remove this comment to see the full error message
          await this.actions.giveRightsAfterAnnouncesCollectionCreate({ objectUri: resourceUri }, { parentCtx: ctx });

          // Add all recipients to the announces collection and WebACL group
          for (let actorUri of arrayOf(activity.to)) {
            await ctx.call('activitypub.collection.add', {
              collectionUri: announcesCollectionUri,
              item: actorUri
            });

            await ctx.call('webacl.group.addMember', {
              groupUri: getAnnouncesGroupUri(resourceUri),
              memberUri: actorUri,
              webId: resource['dc:creator']
            });
          }
        }

        /**
         * CREATE ANNOUNCERS COLLECTION AND ADD RECIPIENTS (IF DELEGATION IS ALLOWED)
         */

        if (activity['interop:delegationAllowed']) {
          if (emitterUri !== resource['dc:creator']) {
            throw new Error(`Only the owner of ${resource.id} can allow delegation`);
          }

          const announcersCollectionUri = await ctx.call('activitypub.collections-registry.createAndAttachCollection', {
            objectUri: resourceUri,
            // @ts-expect-error TS(2339): Property 'settings' does not exist on type '{ matc... Remove this comment to see the full error message
            collection: this.settings.announcersCollectionOptions
          });

          // @ts-expect-error TS(2339): Property 'actions' does not exist on type '{ match... Remove this comment to see the full error message
          await this.actions.giveRightsAfterAnnouncersCollectionCreate({ objectUri: resourceUri }, { parentCtx: ctx });

          // Add all recipients to the announcers collection and WebACL group
          for (let actorUri of arrayOf(activity.to)) {
            await ctx.call('activitypub.collection.add', {
              collectionUri: announcersCollectionUri,
              item: actorUri
            });

            await ctx.call('webacl.group.addMember', {
              groupUri: getAnnouncersGroupUri(resourceUri),
              memberUri: actorUri,
              webId: resource['dc:creator']
            });
          }
        }
      },
      /**
       * On receipt of an announce activity, cache locally the announced object
       */
      async onReceive(ctx: any, activity: any, recipientUri: any) {
        const resourceUri = typeof activity.object === 'string' ? activity.object : activity.object.id;

        await ctx.call('announcer.storeAnnouncedResource', { resourceUri, recipientUri });
      }
    }
  },
  methods: {
    // The recipients of an Announce may see who created the resource (e.g. the organizer of an event)
    // Not for the other ways of sharing, e.g. a profile shared with a group must not reveal the creator's profile
    async giveReadOnCreatorProfile(resource) {
      const creator = await this.broker.call('activitypub.actor.get', { actorUri: resource['dc:creator'] });
      if (!creator.url) return;

      const announcesGroupUri = getAnnouncesGroupUri(resource.id);
      const opts = { meta: { webId: creator.id, dataset: getDatasetFromUri(creator.id) } };
      if (!(await this.broker.call('webacl.group.exist', { groupUri: announcesGroupUri, webId: 'system' }, opts))) {
        await this.broker.call('webacl.group.create', { groupUri: announcesGroupUri, webId: creator.id }, opts);
      }

      await this.broker.call(
        'webacl.resource.addRights',
        {
          resourceUri: creator.url,
          additionalRights: { group: { uri: announcesGroupUri, read: true } },
          webId: creator.id
        },
        opts
      );
    },
    async queueAuthorization(ctx, params) {
      if (this.createJob) {
        await this.createJob('addAuthorization', params.grantee, params, authorizationJobOptions);
      } else {
        await this.addAuthorization(params);
      }
    },
    async addAuthorization({ resourceUri, grantee, emitterUri, delegationAllowed, delegationLimit }) {
      // Same context as the activity processors of the side-effects service
      const dataset = await this.broker.call('auth.account.findDatasetByWebId', { webId: emitterUri });

      await this.broker.call(
        'access-authorizations.addForSingleResource',
        {
          resourceUri,
          grantee,
          accessModes: ['acl:Read'],
          delegationAllowed,
          delegationLimit,
          webId: emitterUri
        },
        { meta: { webId: emitterUri, dataset } }
      );

      // Replacing a previous authorization of the grantee removed them from the announces collections
      if (resourceUri.startsWith(urlJoin(emitterUri, '/'))) {
        const meta = { webId: emitterUri, dataset };
        const resource = await this.broker.call('ldp.resource.get', { resourceUri, accept: MIME_TYPES.JSON }, { meta });
        const collections = [[resource['apods:announces'], getAnnouncesGroupUri(resourceUri)]];
        if (delegationAllowed) collections.push([resource['apods:announcers'], getAnnouncersGroupUri(resourceUri)]);

        for (const [collectionUri, groupUri] of collections) {
          // The collection may still be created by the announce processor
          if (
            !collectionUri ||
            !(await this.broker.call('activitypub.collection.exist', { resourceUri: collectionUri }, { meta }))
          )
            continue;
          await this.broker.call('activitypub.collection.add', { collectionUri, item: grantee }, { meta });
          await this.broker.call('webacl.group.addMember', { groupUri, memberUri: grantee }, { meta });
        }
      }
    }
  },
  queues: {
    addAuthorization: {
      name: '*',
      async process(job: any) {
        await this.addAuthorization(job.data);
        return { resourceUri: job.data.resourceUri, grantee: job.data.grantee };
      }
    }
  },
  events: {
    'ldp.resource.deleted': {
      async handler(ctx) {
        const { oldData, webId } = ctx.params;

        if (oldData['apods:announces'])
          await ctx.call('activitypub.collection.delete', { resourceUri: oldData['apods:announces'], webId });

        if (oldData['apods:announcers'])
          await ctx.call('activitypub.collection.delete', { resourceUri: oldData['apods:announcers'], webId });
      }
    },

    'delegated-access-grants.issued': {
      // When a delegated grant is issued, add the grantee to the announces collection
      // This hack will be gone when we can do without announces/announcers collections
      async handler(ctx) {
        const { delegatedGrant } = ctx.params;

        if (delegatedGrant['interop:granteeType'] === 'interop:Application') {
          this.logger.warn(`Delegated grant is for application, skip adding to the announces collection...`);
          return;
        }

        ctx.meta.webId = delegatedGrant['interop:dataOwner'];
        ctx.meta.dataset = getDatasetFromUri(delegatedGrant['interop:dataOwner']);

        for (const resourceUri of arrayOf(delegatedGrant['interop:hasDataInstance'])) {
          const announcesCollectionUri = await ctx.call('activitypub.collections-registry.createAndAttachCollection', {
            objectUri: resourceUri,
            collection: this.settings.announcesCollectionOptions
          });

          await this.actions.giveRightsAfterAnnouncesCollectionCreate({ objectUri: resourceUri }, { parentCtx: ctx });

          await ctx.call('activitypub.collection.add', {
            collectionUri: announcesCollectionUri,
            item: delegatedGrant['interop:grantee']
          });

          await ctx.call('webacl.group.addMember', {
            groupUri: getAnnouncesGroupUri(resourceUri),
            memberUri: delegatedGrant['interop:grantee']
          });
        }
      }
    }
  }
} satisfies ServiceSchema;

export default AnnouncerSchema;

declare global {
  export namespace Moleculer {
    export interface AllServices {
      [AnnouncerSchema.name]: typeof AnnouncerSchema;
    }
  }
}
