import rdf from '@rdfjs/data-model';
import { ControlledContainerMixin, arrayOf, getDatasetFromUri, getId, getSlugFromUri } from '@semapps/ldp';
import urlJoin from 'url-join';
import { MIME_TYPES } from '@semapps/mime-types';
import { ServiceSchema } from 'moleculer';

const INTEROP = 'http://www.w3.org/ns/solid/interop#';

const RoleRegistrationsSchema = {
  name: 'role-registrations' as const,
  // @ts-expect-error TS(2322): Type '{ settings: { path: null; acceptedTypes: nul... Remove this comment to see the full error message
  mixins: [ControlledContainerMixin],
  settings: {
    acceptedTypes: ['interop:RoleRegistration'],
    excludeFromMirror: true,
    activateTombstones: false,
    typeIndex: 'private'
  },
  dependencies: ['role-registry', 'auth.account'],
  actions: {
    initializeForPerson: {
      async handler(ctx) {
        const { podWebId } = ctx.params;

        const containerUri = await this.actions.getContainerUri({ webId: podWebId }, { parentCtx: ctx });
        await this.actions.waitForContainerCreation({ containerUri }, { parentCtx: ctx });

        return await this.actions.createRole(
          {
            podWebId,
            slug: 'contacts',
            role: {
              'skos:prefLabel': 'Contacts',
              'interop:isSystemRole': true,
              'interop:isDefaultRole': true
            }
          },
          { parentCtx: ctx }
        );
      }
    },

    initializeForGroup: {
      async handler(ctx) {
        const { podWebId, ownerWebId } = ctx.params;

        const containerUri = await this.actions.getContainerUri({ webId: podWebId }, { parentCtx: ctx });
        await this.actions.waitForContainerCreation({ containerUri }, { parentCtx: ctx });

        const specialRights = [
          'interop:ReadMembers',
          'interop:ManageMembers',
          'interop:ManageRoles',
          'interop:ManageAccess'
        ];

        await this.actions.createRole(
          {
            podWebId,
            slug: 'member',
            role: {
              'skos:prefLabel': 'Member',
              'interop:isSystemRole': true,
              'interop:isDefaultRole': true,
              'interop:hasMember': ownerWebId
            }
          },
          { parentCtx: ctx }
        );

        const adminUri = await this.actions.createRole(
          {
            podWebId,
            slug: 'admin',
            role: { 'skos:prefLabel': 'Admin', 'interop:hasSpecialRight': specialRights }
          },
          { parentCtx: ctx }
        );

        // The Owner role keeps its own rights, as the Admin role may be deleted
        await this.actions.createRole(
          {
            podWebId,
            slug: 'owner',
            role: {
              'skos:prefLabel': 'Owner',
              'interop:isSystemRole': true,
              'interop:extendsRole': adminUri,
              'interop:hasSpecialRight': [...specialRights, 'interop:ChangeJoinPolicy'],
              'interop:hasMember': ownerWebId
            }
          },
          { parentCtx: ctx }
        );
      }
    },

    createRole: {
      async handler(ctx) {
        const { podWebId, slug, role } = ctx.params;

        const containerUri = await this.actions.getContainerUri({ webId: podWebId }, { parentCtx: ctx });
        const authAgentUri = await ctx.call('auth-agent.waitForResourceCreation', { webId: podWebId });
        const now = new Date().toISOString();

        const roleRegistrationUri = await this.actions.post(
          {
            resource: {
              type: 'interop:RoleRegistration',
              'interop:registeredBy': podWebId,
              'interop:registeredWith': authAgentUri,
              'interop:registeredAt': now,
              'interop:updatedAt': now,
              ...role
            },
            containerUri,
            slug,
            contentType: MIME_TYPES.JSON,
            webId: podWebId
          },
          { parentCtx: ctx }
        );

        await ctx.call('role-registry.add', { podWebId: podWebId, roleRegistrationUri });
        await this.syncAccess(ctx, podWebId);
        if (this.canManageAccess(role)) await this.setAdminRights(ctx, podWebId, roleRegistrationUri, true);

        return roleRegistrationUri;
      }
    },

    updateRole: {
      async handler(ctx) {
        const { resourceUri, role } = ctx.params;
        const roleRegistration = await this.actions.get({ resourceUri, webId: 'system' }, { parentCtx: ctx });

        await this.actions.put(
          {
            resource: { ...roleRegistration, ...role, 'interop:updatedAt': new Date().toISOString() },
            contentType: MIME_TYPES.JSON,
            webId: 'system'
          },
          { parentCtx: ctx }
        );

        const podWebId = roleRegistration['interop:registeredBy'];
        if (role['interop:extendsRole'] !== undefined) {
          await this.syncAccess(ctx, podWebId);
        }
        if (role['interop:hasSpecialRight'] !== undefined) {
          const canManageAccess = this.canManageAccess(role);
          if (canManageAccess !== this.canManageAccess(roleRegistration)) {
            await this.setAdminRights(ctx, podWebId, resourceUri, canManageAccess);
          }
        }
      }
    },

    addAdminAccess: {
      // Give full access to a new data registration to the roles with the ManageAccess right
      async handler(ctx) {
        const { podWebId, dataRegistrationUri } = ctx.params;
        const roles = await this.actions.listForPod({ podWebId }, { parentCtx: ctx });
        for (const role of roles.filter((r: any) => this.canManageAccess(r))) {
          await this.setAdminAccess(ctx, podWebId, getId(role), dataRegistrationUri, true);
        }
      }
    },

    deleteRole: {
      async handler(ctx) {
        const { podWebId, resourceUri } = ctx.params;

        const roles = await this.actions.listForPod({ podWebId }, { parentCtx: ctx });
        for (const role of roles) {
          if (arrayOf(role['interop:extendsRole']).includes(resourceUri)) {
            await this.actions.patch(
              {
                resourceUri: getId(role),
                triplesToRemove: [
                  rdf.quad(
                    rdf.namedNode(getId(role)),
                    rdf.namedNode(`${INTEROP}extendsRole`),
                    rdf.namedNode(resourceUri)
                  )
                ],
                webId: 'system'
              },
              { parentCtx: ctx }
            );
          }
        }

        const roleRegistration = await this.actions.get({ resourceUri, webId: 'system' }, { parentCtx: ctx });
        if (this.canManageAccess(roleRegistration)) await this.setAdminRights(ctx, podWebId, resourceUri, false);

        await ctx.call('role-registry.remove', { podWebId: podWebId, roleRegistrationUri: resourceUri });
        await this.actions.delete({ resourceUri, webId: 'system' }, { parentCtx: ctx });
        await this.syncAccess(ctx, podWebId);
      }
    },

    isRole: {
      async handler(ctx) {
        const { agentUri, podWebId } = ctx.params;
        const containerUri = await this.actions.getContainerUri({ webId: podWebId }, { parentCtx: ctx });
        const { dataset } = ctx.meta;
        try {
          return await ctx.call(
            'ldp.container.includes',
            { containerUri, resourceUri: agentUri, webId: 'system' },
            { meta: { dataset: getDatasetFromUri(podWebId) } }
          );
        } finally {
          ctx.meta.dataset = dataset;
        }
      }
    },

    getEffectiveMembers: {
      async handler(ctx) {
        const { podWebId } = ctx.params;
        const roles = await this.actions.listForPod({ podWebId }, { parentCtx: ctx });
        const effectiveMembers = this.getEffectiveMembers(roles);
        return Object.fromEntries([...effectiveMembers].map(([roleUri, members]) => [roleUri, [...members]]));
      }
    },

    getUri: {
      async handler(ctx) {
        const { podWebId, role } = ctx.params;
        const containerUri = await this.actions.getContainerUri({ webId: podWebId }, { parentCtx: ctx });
        const uris: string[] = await ctx.call('ldp.container.getUris', { containerUri });
        return uris.find(uri => getSlugFromUri(uri) === role);
      }
    },

    isGroup: {
      cache: { keys: ['podWebId'] },
      async handler(ctx) {
        const account = await ctx.call('auth.account.findByWebId', { webId: ctx.params.podWebId });
        return !!account?.group;
      }
    },

    listForPod: {
      async handler(ctx) {
        const { podWebId } = ctx.params;
        const containerUri = await this.actions.getContainerUri({ webId: podWebId }, { parentCtx: ctx });
        // Read as system, otherwise the permissions of each role are checked
        const container = await this.actions.list({ containerUri, webId: 'system' }, { parentCtx: ctx });
        return arrayOf(container['ldp:contains']);
      }
    },

    getMembers: {
      // Returns the members with all their roles, including the inherited ones
      async handler(ctx) {
        const { podWebId } = ctx.params;
        const roles = await this.actions.listForPod({ podWebId }, { parentCtx: ctx });
        const effectiveMembers = this.getEffectiveMembers(roles);

        const members: Record<string, string[]> = {};
        for (const role of roles) {
          for (const memberUri of effectiveMembers.get(getId(role))!) {
            members[memberUri] = [...(members[memberUri] || []), getSlugFromUri(getId(role))];
          }
        }
        return members;
      }
    },

    listForAgent: {
      async handler(ctx) {
        const { podWebId, agentUri, direct = false } = ctx.params;
        const roles = await this.actions.listForPod({ podWebId }, { parentCtx: ctx });
        if (direct) return roles.filter((role: any) => arrayOf(role['interop:hasMember']).includes(agentUri));

        const effectiveMembers = this.getEffectiveMembers(roles);
        return roles.filter((role: any) => effectiveMembers.get(getId(role))!.has(agentUri));
      }
    },

    hasRole: {
      async handler(ctx) {
        const { podWebId, agentUri, role, direct = false } = ctx.params;
        const roles = await this.actions.listForAgent({ podWebId, agentUri, direct }, { parentCtx: ctx });
        return roles.some((r: any) => getSlugFromUri(getId(r)) === role);
      }
    },

    hasSpecialRight: {
      async handler(ctx) {
        const { podWebId, agentUri, right } = ctx.params;
        const roles = await this.actions.listForAgent({ podWebId, agentUri }, { parentCtx: ctx });
        return roles.some((role: any) => arrayOf(role['interop:hasSpecialRight']).includes(right));
      }
    },

    addMember: {
      async handler(ctx) {
        const { roleRegistrationUri, agentUri } = ctx.params;
        await this.updateMembers(ctx, roleRegistrationUri, {
          triplesToAdd: [this.memberQuad(roleRegistrationUri, agentUri)]
        });
      }
    },

    removeMember: {
      async handler(ctx) {
        const { roleRegistrationUri, agentUri } = ctx.params;
        await this.updateMembers(ctx, roleRegistrationUri, {
          triplesToRemove: [this.memberQuad(roleRegistrationUri, agentUri)]
        });
      }
    }
  },
  methods: {
    async syncAccess(ctx, podWebId) {
      await ctx.call('role-access.syncGrants', { podWebId });
    },
    canManageAccess(role) {
      return arrayOf(role['interop:hasSpecialRight']).includes('interop:ManageAccess');
    },
    // The roles with the ManageAccess right have full access to the data of the group
    // They can also read the registries (see the sai.authorizer)
    async setAdminRights(ctx, podWebId: string, roleRegistrationUri: string, granted: boolean) {
      const dataRegistryUri = await ctx.call('data-registry.waitForResourceCreation', { webId: podWebId });
      const dataRegistry = await ctx.call('data-registry.get', { resourceUri: dataRegistryUri, webId: 'system' });
      for (const dataRegistrationUri of arrayOf(dataRegistry['interop:hasDataRegistration'])) {
        await this.setAdminAccess(ctx, podWebId, roleRegistrationUri, dataRegistrationUri, granted);
      }
    },
    async setAdminAccess(ctx, podWebId: string, roleRegistrationUri: string, dataRegistrationUri: string, granted) {
      const dataRegistration = await ctx.call('data-registrations.get', { dataRegistrationUri });
      const params = {
        shapeTreeUri: dataRegistration['interop:registeredShapeTree'],
        grantee: roleRegistrationUri,
        webId: podWebId
      };
      const opts = { meta: { webId: podWebId, dataset: getDatasetFromUri(podWebId) } };
      if (granted) {
        await ctx.call(
          'access-authorizations.addForShapeTree',
          // The admins may also share the data, e.g. from an application
          { ...params, accessModes: ['acl:Read', 'acl:Create', 'acl:Update', 'acl:Delete'], delegationAllowed: true },
          opts
        );
      } else {
        await ctx.call('access-authorizations.removeForShapeTree', params, opts);
      }
    },
    getEffectiveMembers(roles: any[]) {
      const members = new Map<string, Set<string>>(
        roles.map(role => [getId(role), new Set(arrayOf(role['interop:hasMember']))])
      );

      let changed = true;
      while (changed) {
        changed = false;
        for (const role of roles) {
          for (const extendedRoleUri of arrayOf(role['interop:extendsRole'])) {
            const extendedMembers = members.get(extendedRoleUri);
            if (!extendedMembers) continue;
            for (const memberUri of members.get(getId(role))!) {
              if (!extendedMembers.has(memberUri)) {
                extendedMembers.add(memberUri);
                changed = true;
              }
            }
          }
        }
      }

      // Every agent with a role is a member of the default role
      const allMembers = new Set([...members.values()].flatMap(set => [...set]));
      for (const role of roles) {
        if (role['interop:isDefaultRole'] === true) members.set(getId(role), allMembers);
      }

      return members;
    },
    memberQuad(roleRegistrationUri, agentUri) {
      return rdf.quad(
        rdf.namedNode(roleRegistrationUri),
        rdf.namedNode(`${INTEROP}hasMember`),
        rdf.namedNode(agentUri)
      );
    },
    async updateMembers(ctx, roleRegistrationUri, { triplesToAdd = [], triplesToRemove = [] }) {
      const roleRegistration = await this.actions.get(
        { resourceUri: roleRegistrationUri, webId: 'system' },
        { parentCtx: ctx }
      );
      const updatedAt = rdf.namedNode(`${INTEROP}updatedAt`);
      const dateTime = rdf.namedNode('http://www.w3.org/2001/XMLSchema#dateTime');

      await this.actions.patch(
        {
          resourceUri: getId(roleRegistration),
          triplesToAdd: [
            ...triplesToAdd,
            rdf.quad(rdf.namedNode(roleRegistrationUri), updatedAt, rdf.literal(new Date().toISOString(), dateTime))
          ],
          triplesToRemove: [
            ...triplesToRemove,
            rdf.quad(
              rdf.namedNode(roleRegistrationUri),
              updatedAt,
              rdf.literal(roleRegistration['interop:updatedAt'], dateTime)
            )
          ],
          webId: 'system'
        },
        { parentCtx: ctx }
      );

      await this.syncAccess(ctx, roleRegistration['interop:registeredBy']);
    }
  }
} satisfies ServiceSchema;

export default RoleRegistrationsSchema;

declare global {
  export namespace Moleculer {
    export interface AllServices {
      [RoleRegistrationsSchema.name]: typeof RoleRegistrationsSchema;
    }
  }
}
