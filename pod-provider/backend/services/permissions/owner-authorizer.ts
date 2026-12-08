import { getDatasetFromUri, getWebIdFromUri, isValidIri } from '@semapps/ldp';
import { ServiceSchema } from 'moleculer';

/**
 * Give all rights to the owner of a Pod, and to the owners of a group Pod
 */
const OwnerAuthorizerSchema = {
  name: 'owner.authorizer' as const,
  dependencies: ['permissions', 'ldp', 'auth.account', 'role-registrations'],
  async started() {
    this.baseUrl = await this.broker.call('ldp.getBaseUrl');
    await this.broker.call('permissions.addAuthorizer', { actionName: `${this.name}.hasPermission`, priority: 5 });
  },
  actions: {
    hasPermission: {
      async handler(ctx) {
        const { uri, type, webId } = ctx.params;
        if (type !== 'resource' && type !== 'container') return undefined;
        if (webId === 'anon' || !isValidIri(webId) || !isValidIri(uri) || !uri.startsWith(this.baseUrl)) {
          return undefined;
        }

        const podWebId = getWebIdFromUri(uri);
        if (!podWebId) return undefined;
        if (webId === podWebId) return true;

        if (await this.actions.isGroup({ podWebId }, { parentCtx: ctx })) {
          // The meta is shared with the caller, so its dataset must be restored
          const { dataset } = ctx.meta;
          try {
            return await ctx.call(
              'role-registrations.hasRole',
              { groupWebId: podWebId, agentUri: webId, role: 'owner' },
              { meta: { dataset: getDatasetFromUri(podWebId) } }
            );
          } finally {
            ctx.meta.dataset = dataset;
          }
        }

        return undefined;
      }
    },
    isGroup: {
      visibility: 'private',
      cache: { keys: ['podWebId'] },
      async handler(ctx) {
        const account = await ctx.call('auth.account.findByWebId', { webId: ctx.params.podWebId });
        return !!account?.group;
      }
    }
  }
} satisfies ServiceSchema;

export default OwnerAuthorizerSchema;

declare global {
  export namespace Moleculer {
    export interface AllServices {
      [OwnerAuthorizerSchema.name]: typeof OwnerAuthorizerSchema;
    }
  }
}
