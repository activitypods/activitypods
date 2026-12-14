import type { Context, ServiceSchema } from 'moleculer';
import PodResourcesHandlerMixin from './pod-resources-handler.ts';
import { arrayOf, compact, getId } from '../jsonld.ts';
import type { Registration } from '../services/registrations.ts';

const LDP_CONTEXT = { ldp: 'http://www.w3.org/ns/ldp#' };

/**
 * Attaches a collection to every resource of a shape tree, when it is created.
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
    }
  },
  dependencies: ['pod-collections', 'registrations'],
  methods: {
    async onCreate(ctx: Context, resource: any, webId: string) {
      await this.actions.createAndAttach({ resourceUri: getId(resource), webId }, { parentCtx: ctx });
    }
  },
  actions: {
    createAndAttach(ctx) {
      const { resourceUri, webId, podWebId } = ctx.params;
      const { attachPredicate, collectionOptions, jsonContext } = this.settings;
      return ctx.call('pod-collections.createAndAttach', {
        resourceUri,
        attachPredicate,
        collectionOptions,
        jsonContext,
        podWebId,
        webId
      });
    },
    deleteAndDetach(ctx) {
      const { resourceUri, webId } = ctx.params;
      const { attachPredicate, jsonContext } = this.settings;
      return ctx.call('pod-collections.deleteAndDetach', { resourceUri, attachPredicate, jsonContext, webId });
    },
    getAttached(ctx) {
      const { resourceUri, webId } = ctx.params;
      const { attachPredicate, jsonContext } = this.settings;
      return ctx.call('pod-collections.getAttached', { resourceUri, attachPredicate, jsonContext, webId });
    },
    add(ctx) {
      const { collectionUri, itemUri, webId } = ctx.params;
      return ctx.call('pod-collections.add', { collectionUri, itemUri, webId });
    },
    remove(ctx) {
      const { collectionUri, itemUri, webId } = ctx.params;
      return ctx.call('pod-collections.remove', { collectionUri, itemUri, webId });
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
