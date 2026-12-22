import { Errors, type ServiceSchema } from 'moleculer';
import { arrayOf, compact, getId } from '../jsonld.ts';

export { arrayOf };

const GROUP_TYPES = ['foaf:Group', 'foaf:Organization', 'Group', 'Organization'];

const REGISTERED_AGENT = 'http://www.w3.org/ns/solid/interop#registeredAgent';

const INTEROP_CONTEXT = { interop: 'http://www.w3.org/ns/solid/interop#' };

// The authorization agent links the agent to its registration, given as anchor
const getRegistrationUri = (linkHeader: string | undefined, agentUri: string) => {
  for (const link of (linkHeader ?? '').split(/,\s*(?=<)/)) {
    const [, target, params] = link.match(/^<([^>]+)>(.*)$/) ?? [];
    if (target === agentUri && params?.includes(`rel="${REGISTERED_AGENT}"`)) {
      return params.match(/anchor="([^"]+)"/)?.[1];
    }
  }
};

// Reads the Pods with the signature of the agent
const PodFetcherMixin: Partial<ServiceSchema> = {
  dependencies: ['agent'],
  methods: {
    // Not signed: the Pod provider would fetch the client ID to check the signature, which calls fetchGroup
    async fetchStorage(webId: string) {
      if (!URL.canParse(webId)) throw new Errors.MoleculerClientError('Invalid storage', 400, 'BAD_REQUEST');
      const res = await fetch(webId, { headers: { Accept: 'application/ld+json' } });
      if (!res.ok)
        throw new Errors.MoleculerClientError(`Could not fetch ${webId} (${res.status})`, 400, 'BAD_REQUEST');
      return res.json();
    },
    async fetchGroup(groupWebId: string) {
      const storage = await this.fetchStorage(groupWebId).catch(() => undefined);
      if (![storage?.type ?? storage?.['@type']].flat().some(type => GROUP_TYPES.includes(type))) {
        throw new Errors.MoleculerClientError('The storage must be a group', 400, 'BAD_REQUEST');
      }
      return storage;
    },
    async getJson(ctx, url: string) {
      const { ok, status, body }: any = await ctx.call('agent.fetch', {
        url,
        headers: { Accept: 'application/ld+json' }
      });
      if (!ok) throw new Errors.MoleculerServerError(`Could not fetch ${url} (${status})`, 500, 'FETCH_FAILED');
      return body;
    },
    // The authorization agent of the storage links to the app registration, if there is one
    async findRegistrationUri(ctx, storage: any): Promise<string | undefined> {
      const { 'interop:hasAuthorizationAgent': authAgent } = await compact(storage, INTEROP_CONTEXT);
      if (!getId(authAgent)) return;
      const { headers }: any = await ctx.call('agent.fetch', {
        url: getId(authAgent),
        headers: { Accept: 'application/ld+json' }
      });
      return getRegistrationUri(headers.link, await ctx.call('agent.getClientId'));
    },
    // The container is given by the access grant of the app for this shape tree
    async getContainerUri(ctx, podWebId: string, shapeTreeUri: string): Promise<string | undefined> {
      const registrationUri = await this.findRegistrationUri(ctx, await this.fetchStorage(podWebId));
      if (!registrationUri) return;
      const registration = await compact(await this.getJson(ctx, registrationUri), INTEROP_CONTEXT);
      for (const grantOrUri of arrayOf(registration['interop:hasAccessGrant'])) {
        // A reference compacts to a node with only an @id
        const grant =
          Object.keys(grantOrUri).length > 1
            ? grantOrUri
            : await compact(await this.getJson(ctx, getId(grantOrUri)!), INTEROP_CONTEXT);
        // The delegated grants give access to the containers of other Pods
        if (
          getId(grant['interop:registeredShapeTree']) === shapeTreeUri &&
          getId(grant['interop:dataOwner']) === podWebId
        )
          return getId(grant['interop:hasDataRegistration']);
      }
    }
  }
};

export default PodFetcherMixin;
