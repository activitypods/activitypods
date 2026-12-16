import path from 'node:path';
// @ts-expect-error TS(2614): Module '"moleculer-web"' has no exported member 'E... Remove this comment to see the full error message
import { Errors as E } from 'moleculer-web';
import { arrayOf, getId, getSlugFromUri } from '@semapps/ldp';
import { throw403, throw404 } from '@semapps/middlewares';
import { ServiceSchema } from 'moleculer';

// Roles of personal and group pods
// The members of the system roles are managed elsewhere (groups members and owners, contacts)
const RolesService = {
  name: 'roles' as const,
  dependencies: ['api', 'ldp', 'role-registrations'],
  async started() {
    const basePath = await this.broker.call('ldp.getBasePath');
    this.broker.call('api.addRoute', {
      route: {
        name: 'roles',
        path: path.join(basePath, '/.account'),
        authentication: true,
        aliases: {
          'GET /:username/roles': 'roles.list',
          'POST /:username/roles': 'roles.create',
          'PUT /:username/roles/:role': 'roles.update',
          'DELETE /:username/roles/:role': 'roles.delete',
          'POST /:username/roles/:role/members': 'roles.addMember',
          'DELETE /:username/roles/:role/members': 'roles.removeMember'
        },
        bodyParsers: { json: true }
      }
    });
  },
  actions: {
    list: {
      params: {
        username: { type: 'string' }
      },
      async handler(ctx) {
        const podWebId = await this.checkRight(ctx, ctx.params.username, 'interop:ReadMembers');

        const roles = await ctx.call('role-registrations.listForPod', { podWebId });
        const members = await ctx.call('role-registrations.getEffectiveMembers', { podWebId });
        return roles.map((role: any) => ({
          id: getSlugFromUri(getId(role)),
          uri: getId(role),
          label: role['skos:prefLabel'],
          isDefaultRole: role['interop:isDefaultRole'] === true,
          isSystemRole: role['interop:isSystemRole'] === true,
          extendsRoles: arrayOf(role['interop:extendsRole']).map(uri => getSlugFromUri(uri)),
          specialRights: arrayOf(role['interop:hasSpecialRight']),
          members: members[getId(role)] || []
        }));
      }
    },

    create: {
      params: {
        username: { type: 'string' },
        label: { type: 'string' },
        extendsRoles: { type: 'array', items: 'string', optional: true },
        specialRights: { type: 'array', items: 'string', optional: true }
      },
      async handler(ctx) {
        const { username, ...params } = ctx.params;
        const podWebId = await this.checkRight(ctx, username, 'interop:ManageRoles');

        const role = await this.buildRole(ctx, podWebId, params);
        const roleRegistrationUri = await ctx.call('role-registrations.createRole', {
          podWebId,
          slug: params.label,
          role
        });

        return { id: getSlugFromUri(roleRegistrationUri) };
      }
    },

    update: {
      params: {
        username: { type: 'string' },
        role: { type: 'string' },
        label: { type: 'string' },
        extendsRoles: { type: 'array', items: 'string', optional: true },
        specialRights: { type: 'array', items: 'string', optional: true }
      },
      async handler(ctx) {
        const { username, role: slug, ...params } = ctx.params;
        const podWebId = await this.checkRight(ctx, username, 'interop:ManageRoles');

        const resourceUri = await this.getEditableRoleUri(ctx, podWebId, slug);
        const role = await this.buildRole(ctx, podWebId, params, resourceUri);
        await ctx.call('role-registrations.updateRole', { resourceUri, role });
      }
    },

    delete: {
      params: {
        username: { type: 'string' },
        role: { type: 'string' }
      },
      async handler(ctx) {
        const { username, role: slug } = ctx.params;
        const podWebId = await this.checkRight(ctx, username, 'interop:ManageRoles');

        const resourceUri = await this.getEditableRoleUri(ctx, podWebId, slug);
        await ctx.call('role-registrations.deleteRole', { podWebId, resourceUri });
      }
    },

    addMember: {
      params: {
        username: { type: 'string' },
        role: { type: 'string' },
        memberUri: { type: 'string' }
      },
      async handler(ctx) {
        const { username, role, memberUri } = ctx.params;
        const podWebId = await this.checkRight(ctx, username, 'interop:ManageRoles');

        const roleRegistrationUri = await this.getEditableRoleUri(ctx, podWebId, role);

        const roles = await ctx.call('role-registrations.listForAgent', {
          podWebId,
          agentUri: memberUri,
          direct: true
        });
        if (!roles.some((r: any) => r['interop:isDefaultRole'] === true))
          throw new E.BadRequestError('Only agents with the default role can be given another role');
        if (roles.some((r: any) => getId(r) === roleRegistrationUri)) return;

        await ctx.call('role-registrations.addMember', { roleRegistrationUri, agentUri: memberUri });
      }
    },

    removeMember: {
      params: {
        username: { type: 'string' },
        role: { type: 'string' },
        memberUri: { type: 'string' }
      },
      async handler(ctx) {
        const { username, role, memberUri } = ctx.params;
        const podWebId = await this.checkRight(ctx, username, 'interop:ManageRoles');

        const roleRegistrationUri = await this.getEditableRoleUri(ctx, podWebId, role);
        await ctx.call('role-registrations.removeMember', { roleRegistrationUri, agentUri: memberUri });
      }
    }
  },
  methods: {
    // On a personal pod, only the owner can handle the roles
    async checkRight(ctx, username, right) {
      const account = await ctx.call('auth.account.findByUsername', { username });
      if (!account) throw404('Pod not found');
      const podWebId = account.webId;
      const webId = ctx.meta.webId;
      if (webId === 'system' || webId === podWebId) return podWebId;

      if (account.group) {
        const hasRight = await ctx.call('role-registrations.hasSpecialRight', { podWebId, agentUri: webId, right });
        if (hasRight) return podWebId;
      }
      throw403(`You need the ${right} right on this pod`);
    },
    async getEditableRoleUri(ctx, podWebId, role) {
      const resourceUri = await ctx.call('role-registrations.getUri', { podWebId, role });
      if (!resourceUri) throw404(`Role ${role} not found`);
      const roleRegistration = await ctx.call('role-registrations.get', { resourceUri, webId: 'system' });
      if (roleRegistration['interop:isSystemRole'] === true) throw403('System roles cannot be modified');
      return resourceUri;
    },
    async buildRole(ctx, podWebId, { label, extendsRoles = [], specialRights = [] }, resourceUri?: string) {
      const roles = await ctx.call('role-registrations.listForPod', { podWebId });

      const extendedRolesUris = extendsRoles.map((slug: string) => {
        if (slug === 'owner') throw403('No role can extend the Owner role');
        const extendedRole = roles.find((role: any) => getSlugFromUri(getId(role)) === slug);
        if (!extendedRole) throw404(`Role ${slug} not found`);
        return getId(extendedRole);
      });

      if (resourceUri) {
        const visited = new Set<string>();
        const queue = [...extendedRolesUris];
        while (queue.length > 0) {
          const uri = queue.pop()!;
          if (uri === resourceUri) throw new E.BadRequestError('A role cannot extend itself');
          if (visited.has(uri)) continue;
          visited.add(uri);
          queue.push(...arrayOf(roles.find((role: any) => getId(role) === uri)?.['interop:extendsRole']));
        }
      }

      const webId = ctx.meta.webId;
      if (webId !== 'system') {
        const agentRoles = await ctx.call('role-registrations.listForAgent', { podWebId, agentUri: webId });
        const agentRights = agentRoles.flatMap((role: any) => arrayOf(role['interop:hasSpecialRight']));
        if (specialRights.some((right: string) => !agentRights.includes(right)))
          throw403('You cannot give special rights you do not have');
      }

      return {
        'skos:prefLabel': label,
        'interop:extendsRole': extendedRolesUris,
        'interop:hasSpecialRight': specialRights
      };
    }
  }
} satisfies ServiceSchema;

export default RolesService;

declare global {
  export namespace Moleculer {
    export interface AllServices {
      [RolesService.name]: typeof RolesService;
    }
  }
}
