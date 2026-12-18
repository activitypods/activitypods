const { MoleculerError } = require('moleculer').Errors;
import { ControlledContainerMixin, arrayOf, getId, getWebIdFromUri } from '@semapps/ldp';
import { MIME_TYPES } from '@semapps/mime-types';
import { arraysEqual, getPublicAgentClass, getModesScope, toSaiModes } from '../../../utils.ts';
import ImmutableContainerMixin from '../../../mixins/immutable-container-mixin.ts';
import { ServiceSchema } from 'moleculer';

const AccessAuthorizationsSchema = {
  name: 'access-authorizations' as const,
  mixins: [ImmutableContainerMixin, ControlledContainerMixin],
  settings: {
    acceptedTypes: ['interop:AccessAuthorization'],
    excludeFromMirror: true,
    activateTombstones: false,
    typeIndex: 'private'
  },
  actions: {
    generateFromAccessNeeds: {
      // Generate access authorizations from provided access needs
      async handler(ctx) {
        const { accessNeedsUris, podWebId, grantee } = ctx.params;
        let authorizationsUris = [];

        for (const accessNeedUri of arrayOf(accessNeedsUris)) {
          // Check if an access authorization already exist for this access need
          const authorization = await this.actions.getByAccessNeed({ accessNeedUri, podWebId }, { parentCtx: ctx });
          if (authorization) {
            this.logger.info(
              `Found access authorization ${getId(authorization)} linked with access need ${accessNeedUri}`
            );
            authorizationsUris.push(getId(authorization));
          } else {
            const accessNeed = await ctx.call('ldp.remote.get', { resourceUri: accessNeedUri });

            const dataRegistrationUri = await ctx.call('data-registrations.generateFromShapeTree', {
              shapeTreeUri: accessNeed['interop:registeredShapeTree'],
              podWebId
            });

            const authorizationUri = await this.actions.post(
              {
                resource: {
                  type: 'interop:AccessAuthorization',
                  'interop:dataOwner': podWebId,
                  'interop:grantedBy': podWebId,
                  'interop:grantee': grantee,
                  'interop:granteeType': 'interop:Application',
                  'interop:registeredShapeTree': accessNeed['interop:registeredShapeTree'],
                  'interop:hasDataRegistration': dataRegistrationUri,
                  'interop:accessMode': toSaiModes(
                    accessNeed['interop:accessMode'],
                    getModesScope(accessNeed['interop:preferredScope'])
                  ),
                  'interop:creatorAccessMode': toSaiModes(accessNeed['interop:creatorAccessMode'], 'resource'),
                  'interop:scopeOfAuthorization': accessNeed['interop:preferredScope'] || 'interop:All',
                  'interop:satisfiesAccessNeed': accessNeedUri
                },
                contentType: MIME_TYPES.JSON
              },
              { parentCtx: ctx }
            );

            authorizationsUris.push(authorizationUri);
          }
        }

        await this.actions.deleteOrphans({ appUri: grantee, podWebId }, { parentCtx: ctx });

        return authorizationsUris;
      }
    },

    addForSingleResource: {
      // Add an authorization for a single resource
      // With exclusive, the other resources of the same data registration are not shared anymore with the grantee
      async handler(ctx) {
        const { resourceUri, grantee, delegationAllowed, delegationLimit, exclusive } = ctx.params;
        const accessModes = toSaiModes(ctx.params.accessModes, 'resource');
        const creatorAccessModes =
          ctx.params.creatorAccessModes && toSaiModes(ctx.params.creatorAccessModes, 'resource');
        const webId = ctx.params.webId || ctx.meta.webId;

        const dataRegistration = await ctx.call('data-registrations.getByResourceUri', { resourceUri, webId });
        const dataOwner = dataRegistration['interop:registeredBy'];

        // If the user is sharing a resource they don't own, ensure they have delegation right
        if (dataOwner !== webId) {
          if (getPublicAgentClass(grantee)) {
            throw new MoleculerError('Only the owner of a resource can make it public', 403, 'FORBIDDEN');
          }

          const grant = await ctx.call('access-grants.getByResourceUri', { resourceUri, webId });

          if (
            !grant ||
            grant['interop:delegationAllowed'] !== true ||
            (grant['interop:delegationLimit'] && grant['interop:delegationLimit'] < 1)
          ) {
            throw new MoleculerError('You are not allowed to share this resource', 403, 'FORBIDDEN');
          }
        }

        // Get existing authorizations
        const filteredContainer = await this.actions.list(
          {
            filters: {
              'http://www.w3.org/ns/solid/interop#dataOwner': dataOwner,
              'http://www.w3.org/ns/solid/interop#grantee': grantee,
              'http://www.w3.org/ns/solid/interop#hasDataRegistration': getId(dataRegistration),
              'http://www.w3.org/ns/solid/interop#scopeOfAuthorization':
                'http://www.w3.org/ns/solid/interop#SelectedFromRegistry'
            },
            webId
          },
          { parentCtx: ctx }
        );
        const authorizations = arrayOf(filteredContainer['ldp:contains']);

        if (exclusive) {
          // Added first, so that the grantee never has none of them (e.g. a group caching the resource)
          const authorizationUri = await this.actions.addForSingleResource(
            { ...ctx.params, webId, exclusive: false },
            { parentCtx: ctx }
          );
          const otherUris = authorizations
            .flatMap(auth => arrayOf(auth['interop:hasDataInstance']))
            .filter(uri => uri !== resourceUri);
          for (const otherUri of new Set(otherUris)) {
            await this.actions.removeForSingleResource({ resourceUri: otherUri, grantee, webId }, { parentCtx: ctx });
          }
          return authorizationUri;
        }

        // Check if a authorization was already created for this resource
        const authorizationForResource = authorizations.find(auth =>
          arrayOf(auth['interop:hasDataInstance']).includes(resourceUri)
        );

        if (authorizationForResource) {
          if (
            arraysEqual(authorizationForResource['interop:accessMode'], accessModes) &&
            arraysEqual(authorizationForResource['interop:creatorAccessMode'], creatorAccessModes) &&
            delegationAllowed === authorizationForResource['interop:delegationAllowed'] &&
            delegationLimit === authorizationForResource['interop:delegationLimit']
          ) {
            // If the same access mode was granted for this resource, skip it
            this.logger.info(
              `Resource ${resourceUri} is already shared to ${grantee} with access modes ${accessModes.join(', ')}`
            );
            return getId(authorizationForResource);
          } else {
            // If the properties have changed, delete the authorization for this single resource
            // If other resources are shared with the same access authorization, they will be kept
            // Otherwise, a Delete activity will be sent and then (below) a Create activity with the new grant
            await this.actions.removeForSingleResource({ resourceUri, grantee, webId });
          }
        }

        // Check if a authorization exist with the same access modes and delegation rights
        const authorizationForAccessModes = authorizations.find(
          auth =>
            arraysEqual(arrayOf(auth['interop:accessMode']), arrayOf(accessModes)) &&
            arraysEqual(auth['interop:creatorAccessMode'], creatorAccessModes) &&
            delegationAllowed === auth['interop:delegationAllowed'] &&
            delegationLimit === auth['interop:delegationLimit']
        );

        if (authorizationForAccessModes) {
          // If a authorization exist with the same properties, add the resource
          const { resourceUri: newAuthorizationUri } = await this.actions.put(
            {
              resource: {
                ...authorizationForAccessModes,
                'interop:hasDataInstance': [
                  ...arrayOf(authorizationForAccessModes['interop:hasDataInstance']),
                  resourceUri
                ]
              },
              contentType: MIME_TYPES.JSON,
              webId
            },
            { parentCtx: ctx }
          );
          return newAuthorizationUri;
        } else {
          const newAuthorizationUri = await this.actions.post(
            {
              resource: {
                type: 'interop:AccessAuthorization',
                'interop:dataOwner': dataOwner,
                'interop:grantedBy': webId,
                'interop:grantee': grantee,
                // Public grantees are not social agents
                'interop:granteeType': getPublicAgentClass(grantee) ? undefined : 'interop:SocialAgent',
                'interop:registeredShapeTree': dataRegistration['interop:registeredShapeTree'],
                'interop:hasDataRegistration': getId(dataRegistration),
                'interop:hasDataInstance': resourceUri,
                'interop:accessMode': accessModes,
                'interop:creatorAccessMode': creatorAccessModes,
                'interop:scopeOfAuthorization': 'interop:SelectedFromRegistry',
                'interop:delegationAllowed': delegationAllowed,
                'interop:delegationLimit': delegationLimit
              },
              contentType: MIME_TYPES.JSON,
              webId
            },
            { parentCtx: ctx }
          );

          return newAuthorizationUri;
        }
      }
    },

    removeForSingleResource: {
      // Remove an authorization for a single resource
      // The grantee param is optional. If provided, it will only delete authorizations for the grantee
      async handler(ctx) {
        const { resourceUri, grantee } = ctx.params;
        const webId = ctx.params.webId || ctx.meta.webId;

        const filters = {
          'http://www.w3.org/ns/solid/interop#hasDataInstance': resourceUri,
          'http://www.w3.org/ns/solid/interop#scopeOfAuthorization':
            'http://www.w3.org/ns/solid/interop#SelectedFromRegistry'
        };
        // @ts-expect-error TS(2551): Property 'http://www.w3.org/ns/solid/interop#grant... Remove this comment to see the full error message
        if (grantee) filters['http://www.w3.org/ns/solid/interop#grantee'] = grantee;

        const filteredContainer = await this.actions.list({ filters, webId }, { parentCtx: ctx });

        for (const dataAuthorization of arrayOf(filteredContainer['ldp:contains'])) {
          const resourcesUris = arrayOf(dataAuthorization['interop:hasDataInstance']);
          if (resourcesUris.length === 1) {
            // If the resource is the only one in the authorization, delete it
            await this.actions.delete(
              {
                resourceUri: getId(dataAuthorization),
                webId
              },
              { parentCtx: ctx }
            );
          } else {
            // If other resources are in the authorization, remove it
            await this.actions.put(
              {
                resource: {
                  ...dataAuthorization,
                  'interop:hasDataInstance': resourcesUris.filter(uri => uri !== resourceUri)
                },
                contentType: MIME_TYPES.JSON,
                webId
              },
              { parentCtx: ctx }
            );
          }
        }
      }
    },

    addForShapeTree: {
      // Add an authorization for all the data of same shape tree
      async handler(ctx) {
        const { shapeTreeUri, grantee, delegationAllowed, delegationLimit } = ctx.params;
        const accessModes = toSaiModes(ctx.params.accessModes, 'type');
        const creatorAccessModes =
          ctx.params.creatorAccessModes && toSaiModes(ctx.params.creatorAccessModes, 'resource');
        const webId = ctx.params.webId || ctx.meta.webId;

        const dataRegistrationUri = await ctx.call('data-registrations.generateFromShapeTree', {
          shapeTreeUri,
          podWebId: webId
        });

        const authorization = await this.actions.getForShapeTree(
          { dataRegistrationUri, grantee, webId },
          { parentCtx: ctx }
        );

        if (authorization) {
          if (
            arraysEqual(arrayOf(authorization['interop:accessMode']), arrayOf(accessModes)) &&
            arraysEqual(authorization['interop:creatorAccessMode'], creatorAccessModes) &&
            delegationAllowed === authorization['interop:delegationAllowed'] &&
            delegationLimit === authorization['interop:delegationLimit']
          ) {
            return getId(authorization);
          }
          const { resourceUri } = await this.actions.put(
            {
              resource: {
                ...authorization,
                'interop:accessMode': accessModes,
                'interop:creatorAccessMode': creatorAccessModes,
                'interop:delegationAllowed': delegationAllowed,
                'interop:delegationLimit': delegationLimit
              },
              contentType: MIME_TYPES.JSON,
              webId
            },
            { parentCtx: ctx }
          );
          return resourceUri;
        }

        return await this.actions.post(
          {
            resource: {
              type: 'interop:AccessAuthorization',
              'interop:dataOwner': webId,
              'interop:grantedBy': webId,
              'interop:grantee': grantee,
              'interop:granteeType': getPublicAgentClass(grantee) ? undefined : 'interop:SocialAgent',
              'interop:registeredShapeTree': shapeTreeUri,
              'interop:hasDataRegistration': dataRegistrationUri,
              'interop:accessMode': accessModes,
              'interop:creatorAccessMode': creatorAccessModes,
              'interop:scopeOfAuthorization': 'interop:All',
              'interop:delegationAllowed': delegationAllowed,
              'interop:delegationLimit': delegationLimit
            },
            contentType: MIME_TYPES.JSON,
            webId
          },
          { parentCtx: ctx }
        );
      }
    },

    removeForShapeTree: {
      async handler(ctx) {
        const { shapeTreeUri, grantee } = ctx.params;
        const webId = ctx.params.webId || ctx.meta.webId;

        const dataRegistrationUri = await ctx.call('data-registrations.getByShapeTree', {
          shapeTreeUri,
          podWebId: webId
        });
        if (!dataRegistrationUri) return;

        const authorization = await this.actions.getForShapeTree(
          { dataRegistrationUri, grantee, webId },
          { parentCtx: ctx }
        );
        if (authorization) {
          await this.actions.delete({ resourceUri: getId(authorization), webId }, { parentCtx: ctx });
        }
      }
    },

    getForShapeTree: {
      async handler(ctx) {
        const { dataRegistrationUri, grantee, webId } = ctx.params;

        const filteredContainer = await this.actions.list(
          {
            filters: {
              'http://www.w3.org/ns/solid/interop#dataOwner': webId,
              'http://www.w3.org/ns/solid/interop#grantee': grantee,
              'http://www.w3.org/ns/solid/interop#hasDataRegistration': dataRegistrationUri,
              'http://www.w3.org/ns/solid/interop#scopeOfAuthorization': 'http://www.w3.org/ns/solid/interop#All'
            },
            webId
          },
          { parentCtx: ctx }
        );

        return arrayOf(filteredContainer['ldp:contains'])[0];
      }
    },

    listForShapeTree: {
      async handler(ctx) {
        const { shapeTreeUri } = ctx.params;
        const webId = ctx.params.webId || ctx.meta.webId;

        const dataRegistrationUri = await ctx.call('data-registrations.getByShapeTree', {
          shapeTreeUri,
          podWebId: webId
        });
        if (!dataRegistrationUri) return [];

        const filteredContainer = await this.actions.list(
          {
            filters: {
              'http://www.w3.org/ns/solid/interop#dataOwner': webId,
              'http://www.w3.org/ns/solid/interop#hasDataRegistration': dataRegistrationUri,
              'http://www.w3.org/ns/solid/interop#scopeOfAuthorization': 'http://www.w3.org/ns/solid/interop#All'
            },
            webId
          },
          { parentCtx: ctx }
        );

        return arrayOf(filteredContainer['ldp:contains']).filter(
          (authorization: any) => authorization['interop:granteeType'] !== 'interop:Application'
        );
      }
    },

    listForSingleResource: {
      // List all authorizations for a single resource
      async handler(ctx) {
        const { resourceUri } = ctx.params;
        const webId = ctx.params.webId || ctx.meta.webId;

        const filteredContainer = await this.actions.list(
          {
            filters: {
              'http://www.w3.org/ns/solid/interop#hasDataInstance': resourceUri,
              'http://www.w3.org/ns/solid/interop#scopeOfAuthorization':
                'http://www.w3.org/ns/solid/interop#SelectedFromRegistry'
            },
            webId
          },
          { parentCtx: ctx }
        );

        return arrayOf(filteredContainer['ldp:contains']);
      }
    },

    getByAccessNeed: {
      // Get the access authorization linked with an access need
      async handler(ctx) {
        const { accessNeedUri, podWebId } = ctx.params;

        const filteredContainer = await this.actions.list(
          {
            filters: {
              'http://www.w3.org/ns/solid/interop#satisfiesAccessNeed': accessNeedUri,
              'http://www.w3.org/ns/solid/interop#dataOwner': podWebId
            },
            webId: podWebId
          },
          { parentCtx: ctx }
        );

        return arrayOf(filteredContainer['ldp:contains'])[0];
      }
    },

    listByGrantee: {
      // Get all the access authorizations granted to an agent
      async handler(ctx) {
        const { grantee, webId } = ctx.params;

        const filteredContainer = await this.actions.list(
          {
            filters: {
              'http://www.w3.org/ns/solid/interop#grantee': grantee
            },
            webId
          },
          { parentCtx: ctx }
        );

        return arrayOf(filteredContainer['ldp:contains']);
      }
    },

    listScopeAll: {
      // List all access authorizations with `interop:All` scope
      // An optional shapeTreeUri param can be passed to filter by shape tree
      async handler(ctx) {
        const { podWebId, shapeTreeUri } = ctx.params;

        const filteredContainer = await this.actions.list(
          {
            filters: {
              'http://www.w3.org/ns/solid/interop#scopeOfAuthorization': 'http://www.w3.org/ns/solid/interop#All',
              'http://www.w3.org/ns/solid/interop#registeredShapeTree': shapeTreeUri
            },
            webId: podWebId
          },
          { parentCtx: ctx }
        );

        return arrayOf(filteredContainer['ldp:contains']);
      }
    },

    listScopeAllFromRegistry: {
      // List the access authorizations given to applications for a data registration of another agent (e.g. a group)
      async handler(ctx) {
        const { podWebId, dataRegistrationUri } = ctx.params;

        const filteredContainer = await this.actions.list(
          {
            filters: {
              'http://www.w3.org/ns/solid/interop#scopeOfAuthorization':
                'http://www.w3.org/ns/solid/interop#AllFromRegistry',
              'http://www.w3.org/ns/solid/interop#hasDataRegistration': dataRegistrationUri
            },
            webId: podWebId
          },
          { parentCtx: ctx }
        );

        return arrayOf(filteredContainer['ldp:contains']);
      }
    },

    deleteOrphans: {
      // Delete authorizations which are not linked anymore to an access need (may happen on app upgrade)
      async handler(ctx) {
        const { appUri, podWebId } = ctx.params;
        const dataAuthorizations = await this.actions.listByGrantee(
          { grantee: appUri, webId: podWebId },
          { parentCtx: ctx }
        );
        for (const dataAuthorization of dataAuthorizations) {
          // Authorizations of the v2.1 format (one per access need group) are not linked with a single access need
          if (!dataAuthorization['interop:satisfiesAccessNeed']) continue;
          try {
            await ctx.call('ldp.remote.get', { resourceUri: dataAuthorization['interop:satisfiesAccessNeed'] });
          } catch (e) {
            // @ts-expect-error TS(18046): 'e' is of type 'unknown'.
            if (e.code === 404) {
              this.logger.info(
                `Deleting authorization ${dataAuthorization.id} as it is not linked anymore with an existing access need...`
              );
              await this.actions.delete({ resourceUri: dataAuthorization.id, webId: podWebId });
            } else {
              throw e;
            }
          }
        }
      }
    }
  },
  methods: {
    async isRole(ctx, authorization, podWebId) {
      return await ctx.call('role-registrations.isRole', { agentUri: authorization['interop:grantee'], podWebId });
    }
  },
  hooks: {
    after: {
      async create(ctx, res) {
        // For migration, we don't want to handle the following side-effects
        if (ctx.meta.isMigration === true) return;

        const authorization = res.newData;
        const dataOwner = authorization['interop:dataOwner'];
        const scope = authorization['interop:scopeOfAuthorization'];
        const webId = ctx.params.webId || ctx.meta.webId;

        // Attach the to the authorization registry
        await ctx.call('auth-registry.add', {
          podWebId: webId,
          authorizationUri: getId(authorization)
        });

        const isRole = await this.isRole(ctx, authorization, webId);

        // Check if we need to generate a grant or a delegated grant
        if (isRole) {
          await ctx.call('role-access.addFromAuthorization', { authorization });
        } else if (dataOwner === webId) {
          await ctx.call('access-grants.generateFromAuthorization', { authorization });
        } else {
          await ctx.call('delegated-access-grants.generateFromAuthorization', { authorization });
        }

        if (scope === 'interop:All' && authorization['interop:granteeType'] === 'interop:Application') {
          // Generate delegated grants for all shared resources with the same shape tree
          // This is done in a background job, as there is one delegated grant per contact
          await ctx.call('delegated-access-grants.queueScopeAllAuthorization', { authorization, operation: 'create' });
        }

        return res;
      },
      async delete(ctx, res) {
        const authorization = res.oldData;
        const dataOwner = authorization['interop:dataOwner'];
        const scope = authorization['interop:scopeOfAuthorization'];
        const webId = ctx.params.webId || ctx.meta.webId;

        const isRole = await this.isRole(ctx, authorization, webId);

        if (isRole) {
          await ctx.call('role-access.removeFromAuthorization', {
            authorization,
            isReplacing: ctx.params.isReplacing
          });
        } else {
          // Find grant that match the authorization
          const grant =
            dataOwner === webId
              ? await ctx.call('access-grants.getByAuthorization', { authorization })
              : await ctx.call('delegated-access-grants.getByAuthorization', { authorization });

          if (grant) {
            if (dataOwner === webId) {
              await ctx.call('access-grants.delete', {
                resourceUri: getId(grant),
                webId: 'system',
                isReplacing: ctx.params.isReplacing // Forward the param
              });
            } else {
              await ctx.call('delegated-access-grants.remoteDelete', {
                delegatedGrant: grant
              });
            }
          }
        }

        if (scope === 'interop:All' && authorization['interop:granteeType'] === 'interop:Application') {
          // Delete delegated data grants automatically generated by "interop:All" scope authorizations
          // This is done in a background job, as there is one delegated grant per contact
          await ctx.call('delegated-access-grants.queueScopeAllAuthorization', { authorization, operation: 'delete' });
        }

        // Attach the to the authorization registry
        await ctx.call('auth-registry.remove', {
          podWebId: webId,
          authorizationUri: getId(authorization)
        });

        return res;
      }
    }
  },
  events: {
    'ldp.resource.deleted': {
      async handler(ctx) {
        const { resourceUri, dataset } = ctx.params;
        const webId = getWebIdFromUri(resourceUri);

        // Delete all authorizations associated with this resource
        await this.actions.removeForSingleResource({ resourceUri, webId }, { meta: { dataset }, parentCtx: ctx });
      }
    }
  }
} satisfies ServiceSchema;

export default AccessAuthorizationsSchema;

declare global {
  export namespace Moleculer {
    export interface AllServices {
      [AccessAuthorizationsSchema.name]: typeof AccessAuthorizationsSchema;
    }
  }
}
