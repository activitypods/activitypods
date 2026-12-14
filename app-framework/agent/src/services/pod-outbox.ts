import { Errors, type ServiceSchema } from 'moleculer';
import { DEFAULT_CONTEXT } from '../jsonld.ts';

// Activities posted on behalf of the users, who must have given the apods:PostOutbox special right
const PodOutboxService: ServiceSchema = {
  name: 'pod-outbox',
  settings: {
    jsonContext: DEFAULT_CONTEXT
  },
  dependencies: ['agent'],
  actions: {
    // Returns the URI of the activity
    async post(ctx) {
      const { activity, jsonContext, webId } = ctx.params;
      const { outbox }: any = await ctx.call('agent.getActor', { webId });
      if (!outbox) throw new Errors.MoleculerClientError(`${webId} has no outbox`, 400, 'NO_OUTBOX');

      const res: any = await ctx.call('agent.fetch', {
        url: outbox,
        method: 'POST',
        headers: { 'Content-Type': 'application/ld+json' },
        body: activity['@context'] ? activity : { '@context': jsonContext ?? this.settings.jsonContext, ...activity },
        webId
      });
      if (!res.ok) {
        throw new Errors.MoleculerError(`Could not post to ${outbox} (${res.status})`, res.status, 'POST_FAILED');
      }
      return res.headers.location;
    }
  }
};

export default PodOutboxService;
