import { getWebIdFromUri, getDatasetFromUri, isValidIri } from '@semapps/ldp';
import { MIME_TYPES } from '@semapps/mime-types';
import { ServiceSchema } from 'moleculer';

// The access modes of the grants giving the requested mode
// acl:Append is used to add triples to a resource, or to add a resource to a container
const GRANTED_MODES: Record<string, { resource: string[]; container: string[] }> = {
  'acl:Read': { resource: ['acl:Read'], container: ['acl:Read'] },
  'acl:Append': {
    resource: ['acl:Append', 'acl:Update', 'acl:Write'],
    container: ['acl:Append', 'acl:Create', 'acl:Write']
  },
  'acl:Create': {
    resource: ['acl:Create', 'acl:Append', 'acl:Write'],
    container: ['acl:Create', 'acl:Append', 'acl:Write']
  },
  'acl:Update': { resource: ['acl:Update', 'acl:Write'], container: ['acl:Update', 'acl:Write'] },
  'acl:Delete': { resource: ['acl:Delete', 'acl:Write'], container: ['acl:Delete', 'acl:Write'] },
  'acl:Write': { resource: ['acl:Write'], container: ['acl:Write'] },
  'acl:Control': { resource: ['acl:Control'], container: ['acl:Control'] }
};

const PUBLIC_AGENT = 'http://xmlns.com/foaf/0.1/Agent';
const AUTHENTICATED_AGENT = 'http://www.w3.org/ns/auth/acl#AuthenticatedAgent';

const toValues = (uris: string[]) => uris.map(uri => (uri.startsWith('acl:') ? uri : `<${uri}>`)).join(' ');

/**
 * Give the rights of the access grants and delegated access grants stored on the Pod
 * Runs after the WebACL authorizer, so it is only called for the rights not mapped to WAC permissions
 */
const SaiAuthorizerSchema = {
  name: 'sai.authorizer' as const,
  dependencies: ['permissions', 'data-registrations'],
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

        const grantees = webId === 'anon' ? [PUBLIC_AGENT] : [webId, AUTHENTICATED_AGENT, PUBLIC_AGENT];
        if (!grantees.every(isValidIri)) return undefined;

        // An application has the creator rights when acting for the creator
        const creator = webId === ctx.meta.clientId ? ctx.meta.webId : webId !== 'anon' && webId;

        let dataRegistrationUri;
        if (type === 'resource') {
          dataRegistrationUri = await ctx.call('data-registrations.getUriByResourceUri', { resourceUri: uri });
          // Some callers don't know if the URI is a container
          if (!dataRegistrationUri) {
            if (!(await this.isDataRegistration(ctx, uri))) return undefined;
            type = 'container';
          }
        }
        if (type === 'container') dataRegistrationUri = uri;

        const podUri = getWebIdFromUri(uri);

        return await ctx.call('triplestore.query', {
          query: `
            PREFIX interop: <http://www.w3.org/ns/solid/interop#>
            PREFIX acl: <http://www.w3.org/ns/auth/acl#>
            PREFIX dc: <http://purl.org/dc/terms/>
            ASK
            WHERE {
              VALUES ?type { interop:AccessGrant interop:DelegatedAccessGrant }
              VALUES ?grantee { ${toValues(grantees)} }
              ?grant a ?type ;
                interop:grantee ?grantee ;
                interop:hasDataRegistration <${dataRegistrationUri}> .
              # Copies of grants issued by other Pods are ignored
              FILTER(STRSTARTS(STR(?grant), "${podUri}/"))
              ${
                type === 'container'
                  ? `?grant interop:scopeOfGrant interop:AllFromRegistry .`
                  : `
                    { ?grant interop:scopeOfGrant interop:AllFromRegistry . }
                    UNION
                    { ?grant interop:scopeOfGrant interop:SelectedFromRegistry ; interop:hasDataInstance <${uri}> . }
                  `
              }
              {
                VALUES ?mode { ${toValues(GRANTED_MODES[mode][type])} }
                ?grant interop:accessMode ?mode .
              }
              ${
                type === 'resource' && creator && isValidIri(creator)
                  ? `
                    UNION
                    {
                      VALUES ?creatorMode { ${toValues(GRANTED_MODES[mode].resource)} }
                      ?grant interop:creatorAccessMode ?creatorMode .
                      <${uri}> dc:creator <${creator}> .
                    }
                  `
                  : ''
              }
            }
          `,
          accept: MIME_TYPES.JSON,
          dataset: getDatasetFromUri(uri)
        });
      }
    }
  },
  methods: {
    async isDataRegistration(ctx, uri) {
      return await ctx.call('triplestore.query', {
        query: `
          PREFIX interop: <http://www.w3.org/ns/solid/interop#>
          ASK WHERE { <${uri}> a interop:DataRegistration }
        `,
        accept: MIME_TYPES.JSON,
        dataset: getDatasetFromUri(uri)
      });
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
