import type { Context, ServiceSchema } from 'moleculer';
import PodResourcesHandlerMixin from './pod-resources-handler.ts';
import { arrayOf, compact, getId } from '../jsonld.ts';
import type { Registration } from '../services/registrations.ts';

const LDP_CONTEXT = { ldp: 'http://www.w3.org/ns/ldp#' };

/**
 * Attaches a collection to every resource of a shape tree, when it is created.
 * With createWacGroup, a WAC group with the same members as the collection is kept (apods:CreateWacGroup special right needed).
 */
const PodCollectionsHandlerMixin: Partial<ServiceSchema> = {
  mixins: [PodResourcesHandlerMixin],
  settings: {
    attachPredicate: null,
    collectionOptions: {
      ordered: false,
      summary: undefined,
      // No pagination by default
      itemsPerPage: undefined,
      dereferenceItems: false,
      sortPredicate: 'as:published',
      sortOrder: 'semapps:DescOrder'
    },
    createWacGroup: false
  },
  dependencies: ['pod-collections', 'registrations'],
  methods: {
    async onCreate(ctx: Context, resource: any, webId: string) {
      await this.actions.createAndAttach({ resourceUri: getId(resource), webId }, { parentCtx: ctx });
    },
    getWacGroupUri(ctx: Context, collectionUri: string) {
      return ctx.call('pod-wac-groups.getUriFromCollectionUri', { collectionUri });
    }
  },
  actions: {
    async createAndAttach(ctx) {
      const { resourceUri, webId, podWebId } = ctx.params;
      const { attachPredicate, collectionOptions, jsonContext, createWacGroup } = this.settings;
      const collectionUri: string = await ctx.call('pod-collections.createAndAttach', {
        resourceUri,
        attachPredicate,
        collectionOptions,
        jsonContext,
        podWebId,
        webId
      });
      if (createWacGroup) {
        const groupUri = await this.getWacGroupUri(ctx, collectionUri);
        try {
          await ctx.call('pod-wac-groups.get', { groupUri, webId });
        } catch (e: any) {
          // The collection may have been attached before
          if (e.code !== 404) throw e;
          await ctx.call('pod-wac-groups.create', { groupUri, podWebId, webId });
        }
      }
      return collectionUri;
    },
    async deleteAndDetach(ctx) {
      const { resourceUri, webId } = ctx.params;
      const { attachPredicate, jsonContext, createWacGroup } = this.settings;
      const collectionUri = await this.actions.getAttached({ resourceUri, webId }, { parentCtx: ctx });
      await ctx.call('pod-collections.deleteAndDetach', { resourceUri, attachPredicate, jsonContext, webId });
      if (createWacGroup && collectionUri) {
        try {
          await ctx.call('pod-wac-groups.delete', { groupUri: await this.getWacGroupUri(ctx, collectionUri), webId });
        } catch (e: any) {
          if (e.code !== 404) throw e;
        }
      }
    },
    getAttached(ctx) {
      const { resourceUri, webId } = ctx.params;
      const { attachPredicate, jsonContext } = this.settings;
      return ctx.call('pod-collections.getAttached', { resourceUri, attachPredicate, jsonContext, webId });
    },
    // Same as getAttached, from a resource already fetched
    getCollectionUriFromResource(ctx) {
      const { resource } = ctx.params;
      const { attachPredicate, jsonContext } = this.settings;
      return ctx.call('pod-collections.getAttachedFromResource', { resource, attachPredicate, jsonContext });
    },
    async add(ctx) {
      const { collectionUri, itemUri, webId } = ctx.params;
      await ctx.call('pod-collections.add', { collectionUri, itemUri, webId });
      if (this.settings.createWacGroup) {
        const groupUri = await this.getWacGroupUri(ctx, collectionUri);
        await ctx.call('pod-wac-groups.addMember', { groupUri, memberUri: itemUri, webId });
      }
    },
    async remove(ctx) {
      const { collectionUri, itemUri, webId } = ctx.params;
      await ctx.call('pod-collections.remove', { collectionUri, itemUri, webId });
      if (this.settings.createWacGroup) {
        const groupUri = await this.getWacGroupUri(ctx, collectionUri);
        await ctx.call('pod-wac-groups.removeMember', { groupUri, memberUri: itemUri, webId });
      }
    },
    // For the resources created before the app was registered, or before the service existed
    async createAndAttachMissing(ctx) {
      const registrations: Registration[] = await ctx.call('registrations.list');
      for (const { webId } of registrations) {
        try {
          const container = await compact(
            await this.actions.list({ podWebId: webId, webId }, { parentCtx: ctx }),
            LDP_CONTEXT
          );
          for (const resourceUri of arrayOf(container['ldp:contains']).map(getId)) {
            if (!(await this.actions.getAttached({ resourceUri, webId }, { parentCtx: ctx }))) {
              await this.actions.createAndAttach({ resourceUri, webId }, { parentCtx: ctx });
            }
          }
        } catch (e) {
          this.logger.warn(`Could not attach the missing collections of ${webId}: ${(e as Error).message}`);
        }
      }
    }
  }
};

export default PodCollectionsHandlerMixin;
