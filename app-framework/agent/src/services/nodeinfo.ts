import { createRequire } from 'node:module';
import type { ServiceSchema } from 'moleculer';

export const NODEINFO_SCHEMA = 'http://nodeinfo.diaspora.software/ns/schema/2.1';

const { version } = createRequire(import.meta.url)('../../package.json');

// Number of users and URLs of the app, as other ActivityPods servers publish them
const NodeinfoService: ServiceSchema = {
  name: 'nodeinfo',
  dependencies: ['registrations'],
  actions: {
    getLinks() {
      return { links: [{ rel: NODEINFO_SCHEMA, href: new URL('nodeinfo/2.1', this.broker.metadata.publicUrl).href }] };
    },
    async get(ctx) {
      const { publicUrl } = this.broker.metadata;
      const total = ((await ctx.call('registrations.list')) as unknown[]).length;
      return {
        version: '2.1',
        software: { name: 'activitypods', version, homepage: 'https://activitypods.org' },
        protocols: ['activitypub'],
        services: { inbound: [], outbound: [] },
        openRegistrations: false,
        usage: { users: { total, activeHalfyear: total, activeMonth: total } },
        metadata: {
          frontend_url: publicUrl,
          login_url: new URL('login', publicUrl).href,
          logout_url: new URL('login?logout=true', publicUrl).href
        }
      };
    }
  }
};

export default NodeinfoService;
