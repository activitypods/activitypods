import { ControlledContainerMixin, arrayOf } from '@semapps/ldp';
import type { ServiceSchema } from 'moleculer';

/**
 * Mirror container for access grants which have been granted to the app
 */
const AccessGrantsSchema = {
  name: 'access-grants' as const,
  mixins: [ControlledContainerMixin],
  settings: {
    acceptedTypes: ['interop:AccessGrant'],
    newResourcesPermissions: {}
  },
  actions: {
    getContainerByShapeTree: {
      async handler(ctx) {
        const { shapeTreeUri, podWebId } = ctx.params;

        const app = await ctx.call('app.get');
        const containerUri = await this.actions.getContainerUri({ webId: podWebId }, { parentCtx: ctx });

        const filteredContainer = await this.actions.list(
          {
            containerUri,
            filters: {
              'http://www.w3.org/ns/solid/interop#registeredShapeTree': shapeTreeUri,
              'http://www.w3.org/ns/solid/interop#dataOwner': podWebId,
              'http://www.w3.org/ns/solid/interop#grantee': app.id
            },
            webId: 'system'
          },
          { parentCtx: ctx }
        );

        return filteredContainer['ldp:contains']?.[0]?.['interop:hasDataRegistration'];
      }
    },

    deleteOrphans: {
      // Delete cached grants which are not linked anymore to an access need (may happen on app upgrade)
      async handler(ctx) {
        const { podWebId } = ctx.params;

        const app = await ctx.call('app.get');

        const container = await this.actions.list(
          {
            filters: {
              'http://www.w3.org/ns/solid/interop#dataOwner': podWebId,
              'http://www.w3.org/ns/solid/interop#grantee': app.id
            }
          },
          { parentCtx: ctx }
        );

        for (const accessGrant of arrayOf(container['ldp:contains'])) {
          const accessNeedExist = await ctx.call('access-needs.exist', {
            resourceUri: accessGrant['interop:satisfiesAccessNeed'],
            webId: podWebId
          });
          if (!accessNeedExist) {
            this.logger.info(
              `Deleting cached access grant ${accessGrant.id} as it is not linked anymore with an existing access need...`
            );
            await this.actions.delete({ resourceUri: accessGrant.id, webId: podWebId });
          }
        }
      }
    }
  }
} satisfies ServiceSchema;

export default AccessGrantsSchema;

declare global {
  export namespace Moleculer {
    export interface AllServices {
      [AccessGrantsSchema.name]: typeof AccessGrantsSchema;
    }
  }
}
