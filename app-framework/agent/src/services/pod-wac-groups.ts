import { Errors, type ServiceSchema } from 'moleculer';
import createSlug from 'speakingurl';

// WAC groups of the Pods, which require the apods:CreateWacGroup special right
const PodWacGroupsService: ServiceSchema = {
  name: 'pod-wac-groups',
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
    getGroupsUri(podWebId: string) {
      const { origin, pathname } = new URL(podWebId);
      return `${origin}/_groups${pathname}`;
    },
    getGroupUri({ groupUri, groupSlug, podWebId, webId }: Record<string, string>) {
      if (groupUri) return groupUri;
      // Same slug as the one given by the Pod provider on creation
      const slug = createSlug(groupSlug, { lang: 'fr', custom: { '.': '.', '/': '/' } });
      return `${this.getGroupsUri(podWebId ?? webId)}/${slug}`;
    }
  },
  actions: {
    // Returns the URIs of the members
    async get(ctx) {
      const { body } = await this.request(ctx, {
        url: this.getGroupUri(ctx.params),
        headers: { Accept: 'application/ld+json' },
        webId: ctx.params.webId
      });
      return body;
    },
    // Returns the URIs of the groups of the Pod
    async list(ctx) {
      const { podWebId, webId } = ctx.params;
      const { body } = await this.request(ctx, {
        url: this.getGroupsUri(podWebId ?? webId),
        headers: { Accept: 'application/ld+json' },
        webId
      });
      return body;
    },
    // Returns the URI of the created group. With groupUri, the group must be in the Pod given by podWebId
    async create(ctx) {
      const { groupUri, podWebId, webId } = ctx.params;
      const groupsUri = this.getGroupsUri(podWebId ?? webId);
      let { groupSlug } = ctx.params;
      if (groupUri) {
        if (!groupUri.startsWith(`${groupsUri}/`)) {
          throw new Errors.MoleculerClientError(
            `${groupUri} is not a group of ${podWebId ?? webId}`,
            400,
            'BAD_REQUEST'
          );
        }
        groupSlug = groupUri.slice(groupsUri.length + 1);
      }
      const { headers } = await this.request(ctx, {
        url: groupsUri,
        method: 'POST',
        headers: { Slug: groupSlug },
        webId
      });
      return headers.location;
    },
    // The group with the same path as the collection, for the groups of the members of a collection
    getUriFromCollectionUri(ctx) {
      const { origin, pathname } = new URL(ctx.params.collectionUri);
      return `${origin}/_groups${pathname}`;
    },
    async delete(ctx) {
      await this.request(ctx, { url: this.getGroupUri(ctx.params), method: 'DELETE', webId: ctx.params.webId });
    },
    async addMember(ctx) {
      const { memberUri, webId } = ctx.params;
      await this.request(ctx, {
        url: this.getGroupUri(ctx.params),
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: { memberUri },
        webId
      });
    },
    async removeMember(ctx) {
      const { memberUri, webId } = ctx.params;
      await this.request(ctx, {
        url: this.getGroupUri(ctx.params),
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: { deleteUserUri: memberUri },
        webId
      });
    }
  }
};

export default PodWacGroupsService;
