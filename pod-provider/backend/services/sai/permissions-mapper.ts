import { arrayOf } from '@semapps/ldp';
import { ServiceSchema } from 'moleculer';

// Service that gives the applications WAC permissions on the collections
// The other special rights are checked by the special-rights.authorizer
const PermissionsMapperSchema = {
  name: 'permissions-mapper' as const,
  actions: {
    addPermissionsFromSpecialRights: {
      async handler(ctx) {
        const { podWebId, appUri } = ctx.params;
        // Missing when the app had no special rights, a single string when it had only one
        const specialRightsUris = arrayOf(ctx.params.specialRightsUris);

        // Give read/write permissions on all existing collections
        // plus permission to create collection, if it was requested
        await ctx.call('webacl.resource.addRights', {
          resourceUri: await ctx.call('activitypub.collection.getContainerUri', { webId: podWebId }),
          additionalRights: {
            default: {
              user: {
                uri: appUri,
                read: true,
                write: true
              }
            },
            user: specialRightsUris.includes('apods:CreateCollection')
              ? {
                  uri: appUri,
                  write: true
                }
              : undefined
          },
          webId: 'system'
        });
      }
    },

    removePermissionsFromSpecialRights: {
      async handler(ctx) {
        const { podWebId, appUri } = ctx.params;
        // Missing when the app had no special rights, a single string when it had only one
        const specialRightsUris = arrayOf(ctx.params.specialRightsUris);

        // Remove read/write permissions on all existing collections
        // plus permission to create collection, if it was requested
        await ctx.call('webacl.resource.removeRights', {
          resourceUri: await ctx.call('activitypub.collection.getContainerUri', { webId: podWebId }),
          rights: {
            default: {
              user: {
                uri: appUri,
                read: true,
                write: true
              }
            },
            user: specialRightsUris.includes('apods:CreateCollection')
              ? {
                  uri: appUri,
                  write: true
                }
              : undefined
          },
          webId: 'system'
        });
      }
    }
  }
} satisfies ServiceSchema;

export default PermissionsMapperSchema;

declare global {
  export namespace Moleculer {
    export interface AllServices {
      [PermissionsMapperSchema.name]: typeof PermissionsMapperSchema;
    }
  }
}
