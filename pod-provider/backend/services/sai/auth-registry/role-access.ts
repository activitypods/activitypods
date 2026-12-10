import { arrayOf, getId, getType, getDatasetFromUri } from '@semapps/ldp';
import { MIME_TYPES } from '@semapps/mime-types';
import { ACTIVITY_TYPES } from '@semapps/activitypub';
import { ServiceSchema } from 'moleculer';
import { getScopeOfGrant } from './access-grants.ts';
import { copyGrant, delegationOf } from './delegated-access-grants.ts';
import { arraysEqual, createLock, intersectModes } from '../../../utils.ts';

const INTEROP = 'http://www.w3.org/ns/solid/interop#';

// Authorizations with a role as grantee generate one grant per effective member of the role
// For the data of the pod, the rights are given through the WAC group of the role
// With the interop:All scope, the members also get a delegated grant for each data shared with the group,
// on the same shape tree and with the right to delegate it
// May be returned as a string by the triplestore
const isDelegationAllowed = (resource: any) => `${resource['interop:delegationAllowed']}` === 'true';

const isDelegable = (grant: any) =>
  getType(grant) === 'interop:AccessGrant' &&
  isDelegationAllowed(grant) &&
  (grant['interop:delegationLimit'] === undefined || Number(grant['interop:delegationLimit']) >= 1);

const RoleAccessSchema = {
  name: 'role-access' as const,
  dependencies: ['role-registrations', 'access-authorizations', 'access-grants'],
  created() {
    this.lock = createLock();
  },
  actions: {
    addFromAuthorization: {
      async handler(ctx) {
        const { authorization } = ctx.params;
        const groupWebId = authorization['interop:grantedBy'];

        let replacedAuthorization;
        if (authorization['interop:replaces']) {
          replacedAuthorization = await ctx.call('access-authorizations.get', {
            resourceUri: authorization['interop:replaces'],
            webId: groupWebId
          });
        }

        const members = await ctx.call('role-registrations.getEffectiveMembers', { groupWebId });
        const roleMembers = members[authorization['interop:grantee']] || [];
        await this.syncGrants(ctx, authorization, roleMembers, replacedAuthorization);
        await this.syncDelegatedGrants(ctx, authorization, roleMembers);
      }
    },

    removeFromAuthorization: {
      async handler(ctx) {
        const { authorization, isReplacing } = ctx.params;

        for (const grant of await this.listGrants(ctx, authorization)) {
          await this.deleteGrant(ctx, grant, isReplacing);
        }

        // The authorization replacing this one has already updated the delegated grants
        if (!isReplacing) await this.syncDelegatedGrants(ctx, authorization, []);
      }
    },

    syncFromReceivedGrant: {
      // Called when a grant is received, replaced or deleted
      async handler(ctx) {
        const { grant, podWebId } = ctx.params;

        if (!(await ctx.call('role-registrations.isGroup', { podWebId }))) return;

        const authorizations = await ctx.call('access-authorizations.listScopeAll', {
          podWebId,
          shapeTreeUri: grant['interop:registeredShapeTree']
        });
        if (authorizations.length === 0) return;

        const members = await ctx.call('role-registrations.getEffectiveMembers', { groupWebId: podWebId });
        for (const authorization of authorizations) {
          const roleMembers = members[authorization['interop:grantee']];
          if (roleMembers) await this.syncDelegatedGrants(ctx, authorization, roleMembers);
        }
      }
    },

    syncGrants: {
      // Create or delete the grants of the members, after the members of the roles changed
      async handler(ctx) {
        const { groupWebId } = ctx.params;

        const containerUri = await ctx.call('access-authorizations.getContainerUri', { webId: groupWebId });
        await ctx.call('access-authorizations.waitForContainerCreation', { containerUri });

        const members = await ctx.call('role-registrations.getEffectiveMembers', { groupWebId });
        const container = await ctx.call('access-authorizations.list', { webId: groupWebId });

        for (const authorization of arrayOf(container['ldp:contains'])) {
          const roleMembers = members[authorization['interop:grantee']];
          if (roleMembers) {
            await this.syncGrants(ctx, authorization, roleMembers);
            await this.syncDelegatedGrants(ctx, authorization, roleMembers);
          }
        }
      }
    }
  },
  methods: {
    // The delegated grants are issued and deleted by the group, in a context of their own
    callAsGroup(groupWebId: string, actionName: string, params: any) {
      return this.broker.call(actionName, params, {
        meta: { webId: groupWebId, dataset: getDatasetFromUri(groupWebId) }
      });
    },
    async listGrants(ctx, authorization) {
      // The grants are not linked to the authorization: they are found by their content,
      // which is unique for a role, as authorizations with the same access modes are merged
      const container = await ctx.call('access-grants.list', {
        filters: {
          [`${INTEROP}derivedFromRoleRegistration`]: authorization['interop:grantee'],
          [`${INTEROP}dataOwner`]: authorization['interop:dataOwner'],
          [`${INTEROP}hasDataRegistration`]: authorization['interop:hasDataRegistration']
        },
        webId: authorization['interop:grantedBy']
      });
      return arrayOf(container['ldp:contains']).filter(
        (grant: any) =>
          grant['interop:scopeOfGrant'] === getScopeOfGrant(authorization) &&
          arraysEqual(grant['interop:accessMode'], authorization['interop:accessMode']) &&
          arraysEqual(grant['interop:creatorAccessMode'], authorization['interop:creatorAccessMode']) &&
          arraysEqual(grant['interop:hasDataInstance'], authorization['interop:hasDataInstance']) &&
          isDelegationAllowed(grant) === isDelegationAllowed(authorization) &&
          `${grant['interop:delegationLimit'] ?? ''}` === `${authorization['interop:delegationLimit'] ?? ''}`
      );
    },
    async deleteGrant(ctx, grant, isReplacing?: boolean) {
      await ctx.call('access-grants.delete', { resourceUri: getId(grant), webId: 'system', isReplacing });
    },
    async syncGrants(ctx, authorization, membersUris: string[], replacedAuthorization?: any) {
      const dataOwner = authorization['interop:dataOwner'];
      const members = membersUris.filter(uri => uri !== dataOwner);
      const grants = await this.listGrants(ctx, authorization);
      const replacedGrants = replacedAuthorization ? await this.listGrants(ctx, replacedAuthorization) : [];

      for (const memberUri of members) {
        if (grants.some((grant: any) => grant['interop:grantee'] === memberUri)) continue;

        const replacedGrant = replacedGrants.find((grant: any) => grant['interop:grantee'] === memberUri);

        await ctx.call('access-grants.post', {
          resource: {
            ...authorization,
            id: undefined,
            type: 'interop:AccessGrant',
            'interop:grantee': memberUri,
            'interop:grantedBy': dataOwner,
            'interop:scopeOfGrant': getScopeOfGrant(authorization),
            'interop:scopeOfAuthorization': undefined,
            'interop:replaces': replacedGrant && getId(replacedGrant),
            'interop:derivedFromRoleRegistration': authorization['interop:grantee']
          },
          contentType: MIME_TYPES.JSON,
          webId: dataOwner
        });
      }

      for (const grant of grants) {
        if (!members.includes(grant['interop:grantee'])) await this.deleteGrant(ctx, grant);
      }
    },
    async syncDelegatedGrants(ctx, authorization, membersUris: string[]) {
      if (authorization['interop:scopeOfAuthorization'] !== 'interop:All') return;

      const groupWebId = authorization['interop:grantedBy'];
      const roleUri = authorization['interop:grantee'];
      const shapeTreeUri = authorization['interop:registeredShapeTree'];

      const unlock = await this.lock([groupWebId, roleUri, shapeTreeUri].join('|'));
      try {
        const receivedContainer = await ctx.call('access-grants.list', {
          filters: { [`${INTEROP}registeredShapeTree`]: shapeTreeUri },
          webId: groupWebId
        });
        const receivedGrants = arrayOf(receivedContainer['ldp:contains']).filter(
          (grant: any) => grant['interop:dataOwner'] !== groupWebId && isDelegable(grant)
        );

        const expected = receivedGrants.flatMap((grant: any) => {
          const authModes = arrayOf(authorization['interop:accessMode']);
          const grantModes = arrayOf(grant['interop:accessMode']);
          const accessModes = intersectModes(authModes, grantModes);
          const creatorAccessModes = intersectModes(
            [...authModes, ...arrayOf(authorization['interop:creatorAccessMode'])],
            [...grantModes, ...arrayOf(grant['interop:creatorAccessMode'])]
          ).filter(mode => !accessModes.includes(mode));
          if (accessModes.length === 0 && creatorAccessModes.length === 0) return [];

          return membersUris
            .filter(memberUri => memberUri !== grant['interop:dataOwner'] && memberUri !== groupWebId)
            .map(memberUri => ({
              ...copyGrant(grant),
              type: 'interop:DelegatedAccessGrant',
              'interop:grantee': memberUri,
              'interop:granteeType': 'interop:SocialAgent',
              'interop:grantedBy': groupWebId,
              'interop:delegationOfGrant': getId(grant),
              'interop:accessMode': accessModes,
              'interop:creatorAccessMode': creatorAccessModes.length > 0 ? creatorAccessModes : undefined,
              'interop:derivedFromRoleRegistration': roleUri,
              ...delegationOf(grant)
            }));
        });

        const existingContainer = await ctx.call('delegated-access-grants.list', {
          filters: {
            [`${INTEROP}derivedFromRoleRegistration`]: roleUri,
            [`${INTEROP}registeredShapeTree`]: shapeTreeUri
          },
          webId: groupWebId
        });
        const existing = arrayOf(existingContainer['ldp:contains']);

        const same = (a: any, b: any) =>
          a['interop:delegationOfGrant'] === b['interop:delegationOfGrant'] &&
          a['interop:grantee'] === b['interop:grantee'] &&
          arraysEqual(a['interop:accessMode'], b['interop:accessMode']) &&
          arraysEqual(a['interop:creatorAccessMode'], b['interop:creatorAccessMode']);

        for (const delegatedGrant of existing) {
          if (!expected.some((e: any) => same(e, delegatedGrant))) {
            await this.callAsGroup(groupWebId, 'delegated-access-grants.remoteDelete', { delegatedGrant });
          }
        }

        for (const delegatedGrant of expected) {
          if (existing.some((e: any) => same(e, delegatedGrant))) continue;
          try {
            const delegatedGrantUri = await this.callAsGroup(groupWebId, 'delegated-access-grants.remoteIssue', {
              delegatedGrant
            });
            const outboxUri = await ctx.call('activitypub.actor.getCollectionUri', {
              actorUri: groupWebId,
              predicate: 'outbox'
            });
            await this.callAsGroup(groupWebId, 'activitypub.outbox.post', {
              collectionUri: outboxUri,
              type: ACTIVITY_TYPES.CREATE,
              object: delegatedGrantUri,
              to: delegatedGrant['interop:grantee'],
              transient: true
            });
          } catch (e) {
            // E.g. the grant was deleted meanwhile, or the data owner's server refuses the delegation
            this.logger.warn(
              // @ts-expect-error TS(18046): 'e' is of type 'unknown'.
              `Unable to delegate ${delegatedGrant['interop:delegationOfGrant']} to ${delegatedGrant['interop:grantee']}: ${e.message}`
            );
          }
        }
      } finally {
        unlock();
      }
    }
  }
} satisfies ServiceSchema;

export default RoleAccessSchema;

declare global {
  export namespace Moleculer {
    export interface AllServices {
      [RoleAccessSchema.name]: typeof RoleAccessSchema;
    }
  }
}
