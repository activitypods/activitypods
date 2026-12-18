import path from 'path';
import { arrayOf, getId, getDatasetFromUri, getSlugFromUri } from '@semapps/ldp';
import { throw400, throw403 } from '@semapps/middlewares';
import { MIME_TYPES } from '@semapps/mime-types';
import { ServiceSchema } from 'moleculer';
import { expandPublicGrantee, getPublicAgentClass, isModeGranted, toSaiModes } from '../../../utils.ts';

// May be returned as a string by the triplestore
const isTrue = (value: any) => `${value}` === 'true';

const PROFILE_TYPES = ['as:Profile', 'Profile', 'https://www.w3.org/ns/activitystreams#Profile'];
const GROUP_TYPES = ['foaf:Group', 'foaf:Organization', 'as:Group', 'as:Organization', 'Group', 'Organization'];

const AuthorizationEndpointSchema = {
  name: 'authorization-endpoint' as const,
  dependencies: ['api', 'ldp'],
  async started() {
    const basePath = await this.broker.call('ldp.getBasePath');
    await this.broker.call('api.addRoute', {
      route: {
        name: 'sai-authorization-endpoint',
        path: path.join(basePath, '/.auth-agent/authorizations'),
        authorization: true,
        authentication: false,
        bodyParsers: {
          json: true
        },
        aliases: {
          'GET /': 'authorization-endpoint.getAuthorizations',
          'PUT /': 'authorization-endpoint.updateAuthorizations'
        }
      }
    });
  },
  actions: {
    getAuthorizations: {
      /**
       * Get the access authorizations for a single resource, or for all the data matching a shape tree
       */
      async handler(ctx) {
        const { resource: resourceUri, shapeTree: shapeTreeUri } = ctx.params;

        const podWebId = await this.getPodWebId(ctx, resourceUri, shapeTreeUri);
        const { isGroup, delegateModes, delegateCreatorModes } = await this.checkAccess(
          ctx,
          podWebId,
          resourceUri,
          shapeTreeUri
        );

        const authorizations = resourceUri
          ? await ctx.call('access-authorizations.listForSingleResource', { resourceUri, webId: podWebId })
          : await ctx.call('access-authorizations.listForShapeTree', { shapeTreeUri, webId: podWebId });

        return {
          ...(resourceUri ? { resourceUri } : { shapeTreeUri }),
          isGroup,
          ...(await this.getGrantees(ctx, podWebId, isGroup)),
          // The rights the user may give, if they are not an admin
          ...(delegateModes && { delegateModes, delegateCreatorModes }),
          authorizations: authorizations.map((authorization: any) => ({
            grantee: expandPublicGrantee(authorization['interop:grantee']),
            accessModes: arrayOf(authorization['interop:accessMode']),
            ...(arrayOf(authorization['interop:creatorAccessMode']).length > 0 && {
              creatorAccessModes: arrayOf(authorization['interop:creatorAccessMode'])
            }),
            ...(isTrue(authorization['interop:delegationAllowed']) && { delegationAllowed: true })
          }))
        };
      }
    },

    updateAuthorizations: {
      /**
       * Mass-update access authorizations for a single resource, or for all the data matching a shape tree
       */
      async handler(ctx) {
        const { resourceUri, shapeTreeUri } = ctx.params;
        const authorizations = arrayOf(ctx.params.authorizations).map((authorization: any) => ({
          ...authorization,
          grantee: expandPublicGrantee(authorization.grantee),
          accessModes: toSaiModes(authorization.accessModes, resourceUri ? 'resource' : 'type'),
          ...(authorization.creatorAccessModes && {
            creatorAccessModes: toSaiModes(authorization.creatorAccessModes, 'resource')
          })
        }));

        const podWebId = await this.getPodWebId(ctx, resourceUri, shapeTreeUri);
        const { isGroup, delegateModes, delegateCreatorModes } = await this.checkAccess(
          ctx,
          podWebId,
          resourceUri,
          shapeTreeUri
        );

        // The data of a group can only be shared with its roles and its members
        if (isGroup) {
          const { roles, members } = await this.getGrantees(ctx, podWebId, isGroup);
          const allowedGrantees = [...roles.map((role: any) => role.uri), ...members];
          for (const { grantee, accessModes, creatorAccessModes } of authorizations) {
            if (!allowedGrantees.includes(grantee) && !getPublicAgentClass(grantee))
              throw403(`${grantee} is neither a role nor a member of the group`);

            // A member allowed to share the data cannot give more than their own rights
            if (delegateModes) {
              if (getPublicAgentClass(grantee)) throw403('Only the admins can make the data of the group public');
              if (roles.some((role: any) => role.uri === grantee && role.isAdmin))
                throw403('The access of the admins cannot be changed');
              if (
                arrayOf(accessModes).some((mode: string) => !isModeGranted(mode, delegateModes)) ||
                arrayOf(creatorAccessModes).some(
                  (mode: string) => !isModeGranted(mode, [...delegateModes, ...delegateCreatorModes!])
                )
              )
                throw403('You cannot give more rights than yours');
            }
          }
        }

        for (const { grantee, accessModes, creatorAccessModes, delegationAllowed } of authorizations) {
          const params: any = { resourceUri, shapeTreeUri, grantee, accessModes, creatorAccessModes, webId: podWebId };
          // The grantee may share the data further
          if (delegationAllowed && !getPublicAgentClass(grantee)) params.delegationAllowed = true;
          if (accessModes.length > 0) {
            // A group may share personal data with its members, but they can't share it further
            if (!isGroup && !getPublicAgentClass(grantee) && (await this.isGroup(ctx, grantee))) {
              params.delegationAllowed = true;
              params.delegationLimit = 1;
              // A person appears in a group with a single profile
              if (resourceUri && (await this.isProfile(ctx, resourceUri, podWebId))) params.exclusive = true;
            }
            await ctx.call(
              resourceUri ? 'access-authorizations.addForSingleResource' : 'access-authorizations.addForShapeTree',
              params
            );
          } else {
            await ctx.call(
              resourceUri
                ? 'access-authorizations.removeForSingleResource'
                : 'access-authorizations.removeForShapeTree',
              params
            );
          }
        }
      }
    }
  },
  methods: {
    async getPodWebId(ctx, resourceUri, shapeTreeUri) {
      if (!resourceUri === !shapeTreeUri) throw400('A resource or a shape tree must be provided');

      if (resourceUri) {
        const account = await ctx.call('auth.account.findByUsername', { username: getDatasetFromUri(resourceUri) });
        if (!account || !resourceUri.startsWith(`${account.webId}/`))
          throw403('Only the owner of a resource can manage its authorizations');
        return account.webId;
      }

      // podOwner is still sent by older applications
      return ctx.params.podWebId || ctx.params.podOwner || ctx.meta.webId;
    },
    /**
     * Whether the pod is a group, and the rights of the user if they are only allowed to share this data
     * (not an admin but a member with a grant allowing delegation)
     */
    async checkAccess(
      ctx,
      podWebId,
      resourceUri,
      shapeTreeUri
    ): Promise<{ isGroup: boolean; delegateModes?: string[]; delegateCreatorModes?: string[] }> {
      const { webId } = ctx.meta;

      const account = await ctx.call('auth.account.findByWebId', { webId: podWebId });
      if (!account) throw403('Only the pod owner can manage its authorizations');
      ctx.meta.dataset = account.username;

      if (webId === podWebId) return { isGroup: !!account.group };
      if (!account.group) throw403('Only the pod owner can manage its authorizations');

      const hasRight = await ctx.call('role-registrations.hasSpecialRight', {
        podWebId,
        agentUri: webId,
        right: 'interop:ManageAccess'
      });
      if (hasRight) return { isGroup: true };

      // The right to share all the data of a type allows to share them one by one, not to manage this right
      if (!resourceUri) throw403('You need the interop:ManageAccess right on this group');

      const grant = await this.findDelegationGrant(ctx, webId, podWebId, resourceUri, shapeTreeUri);
      ctx.meta.dataset = account.username;
      if (!grant) throw403('You need the interop:ManageAccess right on this group, or the right to share this data');
      return {
        isGroup: true,
        delegateModes: arrayOf(grant['interop:accessMode']),
        delegateCreatorModes: arrayOf(grant['interop:creatorAccessMode'])
      };
    },
    // A grant given by the group to the user, allowing to share this data.
    // It is found in the pod of the group, as the user may be on another server.
    async findDelegationGrant(ctx, webId, podWebId, resourceUri, shapeTreeUri) {
      const dataRegistrationUri = resourceUri
        ? getId(await ctx.call('data-registrations.getByResourceUri', { resourceUri, webId: podWebId }))
        : await ctx.call('data-registrations.getByShapeTree', { shapeTreeUri, podWebId });
      if (!dataRegistrationUri) return undefined;

      const container = await ctx.call(
        'access-grants.list',
        {
          filters: {
            'http://www.w3.org/ns/solid/interop#grantee': webId,
            'http://www.w3.org/ns/solid/interop#dataOwner': podWebId,
            'http://www.w3.org/ns/solid/interop#hasDataRegistration': dataRegistrationUri
          },
          webId: podWebId
        },
        { meta: { dataset: getDatasetFromUri(podWebId) } }
      );
      return arrayOf(container['ldp:contains'])
        .filter(
          (grant: any) =>
            isTrue(grant['interop:delegationAllowed']) &&
            (grant['interop:scopeOfGrant'] === 'interop:AllFromRegistry' ||
              (resourceUri && arrayOf(grant['interop:hasDataInstance']).includes(resourceUri)))
        )
        .sort((a: any, b: any) => arrayOf(b['interop:accessMode']).length - arrayOf(a['interop:accessMode']).length)[0];
    },
    async isProfile(ctx, resourceUri, webId) {
      const resource = await ctx.call('ldp.resource.get', { resourceUri, accept: MIME_TYPES.JSON, webId });
      return arrayOf(resource.type || resource['@type']).some(type => PROFILE_TYPES.includes(type));
    },
    async isGroup(ctx, agentUri) {
      if (await ctx.call('ldp.remote.isRemote', { resourceUri: agentUri })) {
        const actor = await ctx.call('activitypub.actor.get', { actorUri: agentUri });
        return arrayOf(actor?.type || actor?.['@type']).some(type => GROUP_TYPES.includes(type));
      }
      const account = await ctx.call('auth.account.findByWebId', { webId: agentUri });
      return !!account?.group;
    },
    // On a personal pod, the data can be shared with anyone, so only the roles are returned
    async getGrantees(ctx, podWebId, isGroup) {
      const roles = await ctx.call('role-registrations.listForPod', { podWebId });
      const members = await ctx.call('role-registrations.getEffectiveMembers', { podWebId });
      return {
        roles: roles.map((role: any) => ({
          uri: getId(role),
          id: getSlugFromUri(getId(role)),
          label: role['skos:prefLabel'],
          // The admins have full access to the data of the group
          isAdmin: arrayOf(role['interop:hasSpecialRight']).includes('interop:ManageAccess'),
          isDefaultRole: role['interop:isDefaultRole'] === true,
          membersCount: arrayOf(members[getId(role)]).filter(uri => uri !== podWebId).length
        })),
        ...(isGroup && { members: [...new Set(Object.values(members).flat())].filter(uri => uri !== podWebId) })
      };
    }
  }
} satisfies ServiceSchema;

export default AuthorizationEndpointSchema;

declare global {
  export namespace Moleculer {
    export interface AllServices {
      [AuthorizationEndpointSchema.name]: typeof AuthorizationEndpointSchema;
    }
  }
}
