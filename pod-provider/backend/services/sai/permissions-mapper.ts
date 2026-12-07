import { arrayOf } from '@semapps/ldp';
import { ServiceSchema } from 'moleculer';

// Service that maps special rights to WAC permissions
// The access grants are checked by the SAI authorizer
const PermissionsMapperSchema = {
  name: 'permissions-mapper' as const,
  actions: {
    addPermissionsFromSpecialRights: {
      async handler(ctx) {
        const { podWebId, appUri } = ctx.params;
        // Missing when the app had no special rights, a single string when it had only one
        const specialRightsUris = arrayOf(ctx.params.specialRightsUris);

        // Give read permissions on all activities, if requested
        if (specialRightsUris.includes('apods:ReadInbox') || specialRightsUris.includes('apods:ReadOutbox')) {
          await ctx.call('webacl.resource.addRights', {
            resourceUri: await ctx.call('activitypub.activity.getContainerUri', { webId: podWebId }),
            additionalRights: {
              default: {
                user: {
                  uri: appUri,
                  read: true
                }
              }
            },
            webId: 'system'
          });
        }

        // Give update permission on user's webId, if requested
        if (specialRightsUris.includes('apods:UpdateWebId')) {
          await ctx.call('webacl.resource.addRights', {
            resourceUri: podWebId,
            additionalRights: {
              user: {
                uri: appUri,
                write: true
              }
            },
            webId: 'system'
          });
        }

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

        // Give read/write permissions on the files container
        await ctx.call('webacl.resource.addRights', {
          resourceUri: await ctx.call('files.getContainerUri', { webId: podWebId }),
          additionalRights: {
            user: {
              uri: appUri,
              write: true
            },
            default: {
              user: {
                uri: appUri,
                read: true,
                write: true
              }
            }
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

        // Remove read permissions on all activities, if requested
        if (specialRightsUris.includes('apods:ReadInbox') || specialRightsUris.includes('apods:ReadOutbox')) {
          await ctx.call('webacl.resource.removeRights', {
            resourceUri: await ctx.call('activitypub.activity.getContainerUri', { webId: podWebId }),
            rights: {
              default: {
                user: {
                  uri: appUri,
                  read: true
                }
              }
            },
            webId: 'system'
          });
        }

        // Remove update permission on user's webId, if requested
        if (specialRightsUris.includes('apods:UpdateWebId')) {
          await ctx.call('webacl.resource.removeRights', {
            resourceUri: podWebId,
            rights: {
              user: {
                uri: appUri,
                write: true
              }
            },
            webId: 'system'
          });
        }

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

        // Remove read/write permissions on the files container
        await ctx.call('webacl.resource.removeRights', {
          resourceUri: await ctx.call('files.getContainerUri', { webId: podWebId }),
          rights: {
            default: {
              user: {
                uri: appUri,
                read: true,
                write: true
              }
            }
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
