import { arrayOf, getWebIdFromUri, getDatasetFromUri, isValidIri, hasType, cleanCacheByUri } from '@semapps/ldp';
import { MIME_TYPES } from '@semapps/mime-types';
import { ServiceSchema } from 'moleculer';
import { GRANTED_MODES, getPublicAgentClass } from '../../utils.ts';

const PUBLIC_AGENT = 'http://xmlns.com/foaf/0.1/Agent';
const AUTHENTICATED_AGENT = 'http://www.w3.org/ns/auth/acl#AuthenticatedAgent';
const PUBLIC_URI = 'https://www.w3.org/ns/activitystreams#Public';
const ACL = 'http://www.w3.org/ns/auth/acl#';
const INTEROP = 'http://www.w3.org/ns/solid/interop#';

type Grant = { allFromRegistry: boolean; instances: string[]; modes: string[]; creatorModes: string[] };

// The agent who can read the resources of these containers
const AGENT_PREDICATES: Record<string, string> = {
  'access-grants': 'interop:grantee',
  'delegated-access-grants': 'interop:grantee',
  'social-agent-registrations': 'interop:registeredAgent',
  'app-registrations': 'interop:registeredAgent'
};

// The containers that can be read by the roles with the ManageAccess right
const ADMIN_CONTAINERS = [
  'registry-set',
  'data-registry',
  'auth-registry',
  'access-authorizations',
  'agent-registry',
  'app-registrations',
  'applications',
  'solid-preferences-file',
  'type-indexes',
  'type-registrations'
];

/**
 * Give the rights of the access grants and delegated access grants stored on the Pod
 * The grants are not mapped to WAC permissions anymore (only older grants still have WAC rules)
 * The grants are immutable: the cache is cleaned when they are created or deleted
 */
const SaiAuthorizerSchema = {
  name: 'sai.authorizer' as const,
  dependencies: ['permissions', 'data-registrations', 'ldp.registry', 'role-registrations'],
  async started() {
    await this.broker.call('permissions.addAuthorizer', { actionName: `${this.name}.hasPermission`, priority: 20 });
  },
  actions: {
    hasPermission: {
      async handler(ctx) {
        const { uri, mode, webId } = ctx.params;
        let type: 'resource' | 'container' = ctx.params.type;
        if (type !== 'resource' && type !== 'container') return undefined;
        if (!GRANTED_MODES[mode] || !isValidIri(uri)) return undefined;

        const baseUrl = await ctx.call('ldp.getBaseUrl');
        if (!uri.startsWith(baseUrl)) return undefined;
        if (webId !== 'anon' && !isValidIri(webId)) return undefined;

        const registryAccess = await this.hasRegistryAccess(ctx, uri, type, mode, webId);
        if (registryAccess !== undefined) return registryAccess;

        const { dataRegistrationUri, isDataRegistration } = await ctx.call('sai.authorizer.getDataRegistration', {
          uri
        });
        if (!dataRegistrationUri) return undefined;
        // Some callers don't know if the URI is a container
        if (isDataRegistration) type = 'container';

        const grants: Grant[] = (await ctx.call('sai.authorizer.getGrants', { dataRegistrationUri, webId })).filter(
          (grant: Grant) => grant.allFromRegistry || (type === 'resource' && grant.instances.includes(uri))
        );

        if (grants.some(grant => grant.modes.some(m => GRANTED_MODES[mode][type].includes(m)))) return true;

        // An application has the creator rights when acting for the creator
        const creator = webId === ctx.meta.clientId ? ctx.meta.webId : webId !== 'anon' && webId;
        if (
          type === 'resource' &&
          creator &&
          grants.some(grant => grant.creatorModes.some(m => GRANTED_MODES[mode].resource.includes(m)))
        ) {
          const { creatorUri } = await ctx.call('sai.authorizer.getCreator', { resourceUri: uri });
          return creatorUri === creator;
        }

        return false;
      }
    },

    getGrantees: {
      // Agents who can read the resource through the grants of the Pod, to send them Create/Update/Delete activities
      async handler(ctx): Promise<string[]> {
        const { resourceUri } = ctx.params;
        // Passed for deleted resources, which are not in their data registration anymore
        const dataRegistrationUri =
          ctx.params.dataRegistrationUri ||
          (await ctx.call('sai.authorizer.getDataRegistration', { uri: resourceUri })).dataRegistrationUri;
        if (!dataRegistrationUri) return [];

        const results = await ctx.call('triplestore.query', {
          query: `
            PREFIX interop: <http://www.w3.org/ns/solid/interop#>
            SELECT DISTINCT ?grantee
            WHERE {
              # Oxigraph joins badly the patterns outside of an UNION, so they are repeated in each branch
              GRAPH ?grant {
                {
                  ?grant interop:hasDataRegistration <${dataRegistrationUri}> ;
                    interop:scopeOfGrant interop:AllFromRegistry ;
                    a ?type ;
                    interop:grantee ?grantee ;
                    interop:accessMode <${ACL}Read> .
                }
                UNION
                {
                  ?grant interop:hasDataInstance <${resourceUri}> ;
                    interop:hasDataRegistration <${dataRegistrationUri}> ;
                    a ?type ;
                    interop:grantee ?grantee ;
                    interop:accessMode <${ACL}Read> .
                }
                FILTER(?type IN (interop:AccessGrant, interop:DelegatedAccessGrant))
              }
              FILTER(STRSTARTS(STR(?grant), "${getWebIdFromUri(dataRegistrationUri)}/"))
            }
          `,
          accept: MIME_TYPES.JSON,
          dataset: getDatasetFromUri(dataRegistrationUri)
        });

        return results
          .map(({ grantee }: any) => (grantee.value === PUBLIC_AGENT ? PUBLIC_URI : grantee.value))
          .filter((uri: string) => uri !== AUTHENTICATED_AGENT);
      }
    },
    getDataRegistration: {
      cache: { keys: ['uri'] },
      async handler(ctx) {
        const { uri } = ctx.params;
        const results = await ctx.call('triplestore.query', {
          query: `
            PREFIX ldp: <http://www.w3.org/ns/ldp#>
            PREFIX interop: <http://www.w3.org/ns/solid/interop#>
            SELECT ?dataRegistrationUri ?isDataRegistration
            WHERE {
              {
                GRAPH <${uri}> {
                  <${uri}> a interop:DataRegistration .
                }
                BIND(<${uri}> AS ?dataRegistrationUri)
                BIND(true AS ?isDataRegistration)
              }
              UNION
              {
                GRAPH ?dataRegistrationUri {
                  ?dataRegistrationUri ldp:contains <${uri}> ; a interop:DataRegistration .
                }
              }
            }
          `,
          accept: MIME_TYPES.JSON,
          dataset: getDatasetFromUri(uri)
        });
        // An object, as null values are not cached
        return {
          dataRegistrationUri: results[0]?.dataRegistrationUri?.value || null,
          isDataRegistration: !!results[0]?.isDataRegistration
        };
      }
    },

    getGrants: {
      cache: { keys: ['dataRegistrationUri', 'webId'] },
      async handler(ctx): Promise<Grant[]> {
        const { dataRegistrationUri, webId } = ctx.params;
        const grantees = webId === 'anon' ? [PUBLIC_AGENT] : [webId, AUTHENTICATED_AGENT, PUBLIC_AGENT];
        const podUri = getWebIdFromUri(dataRegistrationUri);

        const results = await ctx.call('triplestore.query', {
          query: `
            PREFIX interop: <http://www.w3.org/ns/solid/interop#>
            SELECT ?grant ?scope ?instance ?mode ?creatorMode
            WHERE {
              # Oxigraph doesn't reorder VALUES, so we start with the data registration
              GRAPH ?grant {
                ?grant interop:hasDataRegistration <${dataRegistrationUri}> ;
                  interop:grantee ?grantee ;
                  a ?type ;
                  interop:scopeOfGrant ?scope .
                FILTER(?grantee IN (${grantees.map(uri => `<${uri}>`).join(', ')}))
                FILTER(?type IN (interop:AccessGrant, interop:DelegatedAccessGrant))
                OPTIONAL { ?grant interop:hasDataInstance ?instance }
                OPTIONAL { ?grant interop:accessMode ?mode }
                OPTIONAL { ?grant interop:creatorAccessMode ?creatorMode }
              }
              # Copies of grants issued by other Pods are ignored
              FILTER(STRSTARTS(STR(?grant), "${podUri}/"))
            }
          `,
          accept: MIME_TYPES.JSON,
          dataset: getDatasetFromUri(dataRegistrationUri)
        });

        const grants: Record<string, Grant> = {};
        const add = (values: string[], value?: string) => {
          if (value && !values.includes(value)) values.push(value);
        };
        for (const { grant, scope, instance, mode, creatorMode } of results) {
          grants[grant.value] ??= {
            allFromRegistry: scope.value === `${INTEROP}AllFromRegistry`,
            instances: [],
            modes: [],
            creatorModes: []
          };
          add(grants[grant.value].instances, instance?.value);
          add(grants[grant.value].modes, mode?.value.replace(ACL, 'acl:'));
          add(grants[grant.value].creatorModes, creatorMode?.value.replace(ACL, 'acl:'));
        }
        return Object.values(grants);
      }
    },

    getCreator: {
      cache: { keys: ['resourceUri'] },
      async handler(ctx) {
        const { resourceUri } = ctx.params;
        const results = await ctx.call('triplestore.query', {
          query: `
            PREFIX dc: <http://purl.org/dc/terms/>
            SELECT ?creator WHERE { GRAPH <${resourceUri}> { <${resourceUri}> dc:creator ?creator } }
          `,
          accept: MIME_TYPES.JSON,
          dataset: getDatasetFromUri(resourceUri)
        });
        return { creatorUri: results[0]?.creator?.value || null };
      }
    },

    // To be called after the grants or the data registrations have been modified directly in the triplestore
    clearCache: {
      async handler() {
        if (this.broker.cacher) await this.broker.cacher.clean(`${this.name}.**`);
      }
    },

    invalidateUri: {
      async handler(ctx) {
        const { uri } = ctx.params;
        await this.cleanByUri('getDataRegistration', uri);
        await this.cleanByUri('getCreator', uri);
      }
    }
  },
  events: {
    'ldp.resource.created': {
      async handler(ctx) {
        await this.invalidate(ctx, ctx.params.resourceUri, ctx.params.newData);
      }
    },
    'ldp.resource.deleted': {
      async handler(ctx) {
        await this.invalidate(ctx, ctx.params.resourceUri, ctx.params.oldData, true);
      }
    },
    'ldp.container.attached': {
      async handler(ctx) {
        await this.cleanByUri('getDataRegistration', ctx.params.resourceUri);
      }
    },
    // E.g. a resource shared with a group which is removed from its cache
    'ldp.container.detached': {
      async handler(ctx) {
        await this.cleanByUri('getDataRegistration', ctx.params.resourceUri);
      }
    }
  },
  methods: {
    // The grants are readable by their grantee and the registrations by their registered agent
    // The granter of a delegated grant can also delete it
    async hasRegistryAccess(ctx, uri: string, type: string, mode: string, webId: string) {
      const containerUri =
        type === 'container' ? uri : await ctx.call('ldp.registry.getContainerUri', { resourceUri: uri });
      if (!containerUri) return undefined;
      const { name } = await ctx.call('ldp.registry.getByUri', { containerUri });

      if (ADMIN_CONTAINERS.includes(name) && mode === 'acl:Read' && webId !== 'anon') {
        if (await this.canManageAccess(ctx, uri, webId)) return true;
      }
      if (type !== 'resource' || !AGENT_PREDICATES[name]) return undefined;

      // Read in the dataset of the resource, otherwise it is considered as remote
      // The meta is shared with the caller, so its dataset must be restored
      const { dataset } = ctx.meta;
      let resource;
      try {
        resource = await ctx.call(
          'ldp.resource.get',
          { resourceUri: uri, accept: MIME_TYPES.JSON, webId: 'system' },
          { meta: { dataset: getDatasetFromUri(uri) } }
        );
      } finally {
        ctx.meta.dataset = dataset;
      }
      if (name === 'delegated-access-grants' && resource['interop:grantedBy'] === webId) {
        return ['acl:Read', 'acl:Write', 'acl:Delete'].includes(mode);
      }

      if (mode !== 'acl:Read') return false;
      const agentUri = resource[AGENT_PREDICATES[name]];
      const publicAgentClass = getPublicAgentClass(agentUri);
      if (publicAgentClass === 'anon') return true;
      if (publicAgentClass === 'anyUser') return webId !== 'anon';
      return agentUri === webId;
    },
    async canManageAccess(ctx, uri: string, webId: string): Promise<boolean> {
      const podWebId = getWebIdFromUri(uri);
      if (!(await ctx.call('role-registrations.isGroup', { podWebId }))) return false;
      // The meta is shared with the caller, so its dataset must be restored
      const { dataset } = ctx.meta;
      try {
        return await ctx.call(
          'role-registrations.hasSpecialRight',
          { groupWebId: podWebId, agentUri: webId, right: 'interop:ManageAccess' },
          { meta: { dataset: getDatasetFromUri(podWebId) } }
        );
      } finally {
        ctx.meta.dataset = dataset;
      }
    },
    async cleanByUri(actionName, uri) {
      if (this.broker.cacher && uri) await cleanCacheByUri(this.broker.cacher, `${this.name}.${actionName}`, uri);
    },
    async invalidate(ctx, resourceUri, data, deleted = false) {
      await this.cleanByUri('getDataRegistration', resourceUri);
      await this.cleanByUri('getCreator', resourceUri);
      if (data && (hasType(data, 'interop:AccessGrant') || hasType(data, 'interop:DelegatedAccessGrant'))) {
        const dataRegistrationUri = data['interop:hasDataRegistration'];
        await this.cleanByUri('getGrants', dataRegistrationUri);
        // The resources read with a deleted grant are still in the cache of the grantee
        if (deleted && this.broker.cacher) {
          if (data['interop:scopeOfGrant'] === 'interop:AllFromRegistry') {
            await ctx.call('ldp.cache.invalidateContainer', { containerUri: dataRegistrationUri });
            await this.broker.cacher.clean(`ldp.resource.get:${dataRegistrationUri}/**`);
          } else {
            for (const uri of arrayOf(data['interop:hasDataInstance'])) {
              await ctx.call('ldp.cache.invalidateResource', { resourceUri: uri });
            }
          }
        }
      }
    }
  }
} satisfies ServiceSchema;

export default SaiAuthorizerSchema;

declare global {
  export namespace Moleculer {
    export interface AllServices {
      [SaiAuthorizerSchema.name]: typeof SaiAuthorizerSchema;
    }
  }
}
