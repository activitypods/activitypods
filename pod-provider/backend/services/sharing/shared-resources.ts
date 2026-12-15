import { arrayOf, getType, getDatasetFromUri } from '@semapps/ldp';
import { MIME_TYPES } from '@semapps/mime-types';
import { ServiceSchema } from 'moleculer';

// Resources selected by their owner and shared with a group are cached in the group's storage,
// if the group has a data registration for the same shape tree, so they can be listed with its own data
const SharedResourcesSchema = {
  name: 'shared-resources' as const,
  dependencies: ['data-registrations'],
  actions: {
    addFromReceivedGrant: {
      async handler(ctx) {
        const { grant, podWebId } = ctx.params;

        const dataRegistrationUri = await this.getDataRegistrationForGrant(ctx, grant, podWebId);
        if (!dataRegistrationUri) return;

        for (const resourceUri of arrayOf(grant['interop:hasDataInstance'])) {
          try {
            await ctx.call('ldp.remote.store', { resourceUri, webId: podWebId });
            await ctx.call('ldp.container.attach', {
              containerUri: dataRegistrationUri,
              resourceUri,
              webId: podWebId
            });
          } catch (e) {
            this.logger.warn(`Could not cache ${resourceUri} shared with ${podWebId}: ${(e as Error).message}`);
          }
        }
      }
    },

    removeFromReceivedGrant: {
      // Called when a received grant is deleted or replaced, before its local copy is deleted
      async handler(ctx) {
        const { grantUri, podWebId, newGrant } = ctx.params;

        let grant;
        try {
          grant = await ctx.call('ldp.remote.get', { resourceUri: grantUri, strategy: 'cacheOnly', webId: podWebId });
        } catch (e) {
          return;
        }

        if (!(await this.getDataRegistrationForGrant(ctx, grant, podWebId))) return;

        const keptResources = newGrant ? arrayOf(newGrant['interop:hasDataInstance']) : [];

        for (const resourceUri of arrayOf(grant['interop:hasDataInstance'])) {
          if (keptResources.includes(resourceUri)) continue;
          if (await this.isSharedByOtherGrant(ctx, resourceUri, grantUri, podWebId)) continue;

          try {
            // Also detach the resource from its container
            await ctx.call('ldp.remote.delete', { resourceUri, webId: podWebId });
          } catch (e) {
            this.logger.warn(`Could not delete cached ${resourceUri} from ${podWebId}: ${(e as Error).message}`);
          }
        }
      }
    }
  },
  methods: {
    async getDataRegistrationForGrant(ctx, grant, podWebId: string) {
      if (getType(grant) !== 'interop:AccessGrant' || grant['interop:scopeOfGrant'] !== 'interop:SelectedFromRegistry')
        return;

      const account = await ctx.call('auth.account.findByWebId', { webId: podWebId });
      if (!account?.group) return;

      return await ctx.call('data-registrations.getByShapeTree', {
        shapeTreeUri: grant['interop:registeredShapeTree'],
        podWebId
      });
    },
    async isSharedByOtherGrant(ctx, resourceUri: string, grantUri: string, podWebId: string) {
      return await ctx.call('triplestore.query', {
        query: `
          PREFIX interop: <http://www.w3.org/ns/solid/interop#>
          ASK {
            GRAPH ?grant {
              ?grant a interop:AccessGrant ;
                interop:grantee <${podWebId}> ;
                interop:hasDataInstance <${resourceUri}> .
            }
            FILTER(?grant != <${grantUri}>)
          }
        `,
        accept: MIME_TYPES.JSON,
        webId: 'system',
        dataset: getDatasetFromUri(podWebId)
      });
    }
  }
} satisfies ServiceSchema;

export default SharedResourcesSchema;

declare global {
  export namespace Moleculer {
    export interface AllServices {
      [SharedResourcesSchema.name]: typeof SharedResourcesSchema;
    }
  }
}
