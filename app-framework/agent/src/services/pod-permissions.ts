import { Errors, type ServiceSchema } from 'moleculer';
import { arrayOf } from '../jsonld.ts';

const AGENT_PREDICATES = ['acl:agent', 'acl:agentGroup', 'acl:agentClass'];
const MODES = ['acl:Read', 'acl:Append', 'acl:Write', 'acl:Control'];

const getAclContext = (aclUri: string) => ({
  '@base': aclUri,
  acl: 'http://www.w3.org/ns/auth/acl#',
  foaf: 'http://xmlns.com/foaf/0.1/',
  'acl:agent': { '@type': '@id' },
  'acl:agentGroup': { '@type': '@id' },
  'acl:agentClass': { '@type': '@id' },
  'acl:mode': { '@type': '@id' },
  'acl:accessTo': { '@type': '@id' }
});

// WAC permissions of the resources of the Pods, for the cases which are not covered by the access grants
const PodPermissionsService: ServiceSchema = {
  name: 'pod-permissions',
  dependencies: ['agent'],
  methods: {
    async request(ctx, params: Record<string, any>) {
      const res: any = await ctx.call('agent.fetch', { ...params, proxy: false });
      if (!res.ok) {
        throw new Errors.MoleculerError(
          `Could not ${params.method ?? 'GET'} ${params.url} (${res.status})`,
          res.status,
          'POD_REQUEST_FAILED'
        );
      }
      return res;
    },
    async getAclUri(ctx, uri: string, webId: string) {
      const { headers } = await this.request(ctx, { url: uri, method: 'HEAD', webId });
      const aclLink = (headers.link ?? '')
        .split(',')
        .map((link: string) => link.match(/<([^>]+)>\s*;.*rel="?acl"?/))
        .find(Boolean);
      if (!aclLink) throw new Errors.MoleculerError(`No ACL link for ${uri}`, 400, 'NO_ACL_LINK');
      return aclLink[1];
    },
    checkParams({ agentPredicate, mode }: Record<string, string>) {
      if (!AGENT_PREDICATES.includes(agentPredicate)) {
        throw new Errors.ValidationError(`The agentPredicate must be one of ${AGENT_PREDICATES.join(', ')}`);
      }
      if (!MODES.includes(mode)) {
        throw new Errors.ValidationError(`The mode must be one of ${MODES.join(', ')}`);
      }
    }
  },
  actions: {
    // Returns the authorizations of the resource
    async get(ctx) {
      const { uri, webId } = ctx.params;
      const { body } = await this.request(ctx, {
        url: await this.getAclUri(ctx, uri, webId),
        headers: { Accept: 'application/ld+json' },
        webId
      });
      return arrayOf(body['@graph']);
    },
    async add(ctx) {
      const { uri, agentUri, agentPredicate, mode, webId } = ctx.params;
      this.checkParams(ctx.params);
      const aclUri = await this.getAclUri(ctx, uri, webId);

      await this.request(ctx, {
        url: aclUri,
        method: 'PATCH',
        headers: { 'Content-Type': 'application/ld+json' },
        body: {
          '@context': getAclContext(aclUri),
          '@graph': [
            {
              '@id': `#${mode.replace('acl:', '')}`,
              '@type': 'acl:Authorization',
              [agentPredicate]: agentUri,
              'acl:accessTo': uri,
              'acl:mode': mode
            }
          ]
        },
        webId
      });
    },
    async remove(ctx) {
      const { uri, agentUri, agentPredicate, mode, webId } = ctx.params;
      this.checkParams(ctx.params);

      // No API to remove permissions, so the remaining ones are put back
      const currentPermissions = await this.actions.get({ uri, webId }, { parentCtx: ctx });
      const updatedPermissions = currentPermissions
        .filter((authorization: any) => !authorization['@id'].includes('#Default'))
        .map((authorization: any) => {
          if (!arrayOf(authorization['acl:mode']).includes(mode)) return authorization;
          const agents = arrayOf(authorization[agentPredicate]).filter((agent: any) => agent !== agentUri);
          return { ...authorization, [agentPredicate]: agents };
        })
        .filter((authorization: any) =>
          AGENT_PREDICATES.some(predicate => arrayOf(authorization[predicate]).length > 0)
        );

      const aclUri = await this.getAclUri(ctx, uri, webId);
      await this.request(ctx, {
        url: aclUri,
        method: 'PUT',
        headers: { 'Content-Type': 'application/ld+json' },
        body: { '@context': getAclContext(aclUri), '@graph': updatedPermissions },
        webId
      });
    }
  }
};

export default PodPermissionsService;
