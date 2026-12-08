import { arrayOf, getDatasetFromUri, getWebIdFromUri, isValidIri } from '@semapps/ldp';
import { ServiceSchema } from 'moleculer';

const READ = ['acl:Read'];
const WRITE = ['acl:Write', 'acl:Append', 'acl:Update'];
const FULL = [...READ, ...WRITE, 'acl:Create', 'acl:Delete'];

/**
 * Give the rights of the special rights to the applications registered on a Pod
 * The rights on the collections are still given by WAC rules (see permissions-mapper)
 */
const SpecialRightsAuthorizerSchema = {
  name: 'special-rights.authorizer' as const,
  dependencies: ['permissions', 'ldp.registry', 'app-registrations'],
  async started() {
    this.baseUrl = await this.broker.call('ldp.getBaseUrl');
    await this.broker.call('permissions.addAuthorizer', { actionName: `${this.name}.hasPermission`, priority: 20 });
  },
  actions: {
    hasPermission: {
      async handler(ctx) {
        const { uri, type, mode, webId } = ctx.params;
        if (type !== 'resource' && type !== 'container') return undefined;
        if (webId === 'anon' || !isValidIri(webId) || !uri.startsWith(this.baseUrl)) return undefined;

        const podWebId = getWebIdFromUri(uri);
        if (!podWebId || webId === podWebId) return undefined;

        const { registered, specialRights } = await this.actions.getSpecialRights(
          { podWebId, appUri: webId },
          { parentCtx: ctx }
        );
        if (!registered) return undefined;

        // Some callers don't know if the URI is a container
        const { name: containerName } = await ctx.call('ldp.registry.getByUri', { containerUri: uri });
        if (containerName) return this.getContainerModes(containerName).includes(mode) || undefined;

        const containerUri = await ctx.call('ldp.registry.getContainerUri', { resourceUri: uri });
        if (!containerUri) return undefined;
        const { name } = await ctx.call('ldp.registry.getByUri', { containerUri });

        return this.getResourceModes(name, specialRights).includes(mode) || undefined;
      }
    },
    getSpecialRights: {
      visibility: 'private',
      cache: { keys: ['podWebId', 'appUri'] },
      async handler(ctx) {
        const { podWebId, appUri } = ctx.params;
        // The meta is shared with the caller, so its dataset must be restored
        const { dataset } = ctx.meta;
        try {
          const registration = await ctx.call(
            'app-registrations.getForAgent',
            { agentUri: appUri, podWebId },
            { meta: { dataset: getDatasetFromUri(podWebId) } }
          );
          return {
            registered: !!registration,
            specialRights: arrayOf(registration?.['apods:hasSpecialRights'])
          };
        } finally {
          ctx.meta.dataset = dataset;
        }
      }
    },
    invalidate: {
      async handler() {
        if (this.broker.cacher) await this.broker.cacher.clean(`${this.name}.getSpecialRights:**`);
      }
    }
  },
  methods: {
    getContainerModes(containerName: string): string[] {
      return containerName === 'files' ? ['acl:Create', 'acl:Append', 'acl:Write'] : [];
    },
    getResourceModes(containerName: string, specialRights: string[]): string[] {
      switch (containerName) {
        case 'activitypub.activity':
          return specialRights.includes('apods:ReadInbox') || specialRights.includes('apods:ReadOutbox') ? READ : [];
        case 'webid':
          return specialRights.includes('apods:UpdateWebId') ? WRITE : [];
        case 'files':
          return FULL;
        default:
          return [];
      }
    }
  }
} satisfies ServiceSchema;

export default SpecialRightsAuthorizerSchema;

declare global {
  export namespace Moleculer {
    export interface AllServices {
      [SpecialRightsAuthorizerSchema.name]: typeof SpecialRightsAuthorizerSchema;
    }
  }
}
