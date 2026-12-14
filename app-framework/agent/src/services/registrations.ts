import { Errors, type ServiceSchema } from 'moleculer';
import PodFetcherMixin from '../mixins/pod-fetcher.ts';
import { arrayOf, compact, getId } from '../jsonld.ts';
import { createStore } from '../store.ts';

export interface Registration {
  // The user or group who registered the app
  webId: string;
  registrationUri: string;
  specialRights: string[];
  updatedAt: string;
}

const REGISTRATION_CONTEXT = {
  interop: 'http://www.w3.org/ns/solid/interop#',
  apods: 'http://activitypods.org/ns/core#'
};

const hasType = (activity: any, type: string) => arrayOf(activity.type ?? activity['@type']).includes(type);

// The users and groups who registered the app, kept up to date by the activities their Pod provider
// sends to the inbox of the agent. Emits app.registered, app.upgraded and app.unregistered.
const RegistrationsService: ServiceSchema = {
  name: 'registrations',
  mixins: [PodFetcherMixin],
  started() {
    this.store = createStore<Registration>('registrations', this.broker.metadata);
  },
  async stopped() {
    await this.store?.flush();
  },
  methods: {
    async fetchRegistration(ctx, registrationUri: string) {
      const registration = await compact(await this.getJson(ctx, registrationUri), REGISTRATION_CONTEXT);
      if (getId(registration['interop:registeredAgent']) !== (await ctx.call('agent.getClientId'))) {
        throw new Errors.MoleculerClientError(`${registrationUri} is not for this app`, 400, 'BAD_REQUEST');
      }
      return registration;
    },
    async save(ctx, webId: string, registrationUri: string, { silent = false } = {}) {
      const registration = await this.fetchRegistration(ctx, registrationUri);
      if (getId(registration['interop:registeredBy']) !== webId) {
        throw new Errors.MoleculerClientError(`${registrationUri} was not registered by ${webId}`, 403, 'FORBIDDEN');
      }
      const previous: Registration | undefined = await this.store.get(webId);
      const value: Registration = {
        webId,
        registrationUri,
        specialRights: arrayOf(registration['apods:hasSpecialRights'])
          .map(getId)
          .filter((right): right is string => !!right),
        updatedAt: new Date().toISOString()
      };
      await this.store.set(webId, value);
      if (!previous) ctx.emit('app.registered', value);
      else if (!silent) ctx.emit('app.upgraded', value);
      return value;
    },
    async remove(ctx, webId: string) {
      const previous: Registration | undefined = await this.store.get(webId);
      if (!previous) return;
      await this.store.delete(webId);
      ctx.emit('app.unregistered', previous);
    }
  },
  actions: {
    async get(ctx) {
      return (await this.store.get(ctx.params.webId)) ?? null;
    },
    list() {
      return this.store.list();
    },
    // Called with the activities received in the inbox, once their signature is checked
    async receive(ctx) {
      const { activity, signer } = ctx.params;
      if (activity.actor !== signer) throw new Errors.MoleculerClientError('Invalid actor', 401, 'INVALID_ACTOR');
      const registrationUri = getId(activity.object);
      if (!registrationUri) return;

      if (hasType(activity, 'Create') || hasType(activity, 'Update')) {
        await this.save(ctx, activity.actor, registrationUri);
      } else if (hasType(activity, 'Delete')) {
        const previous: Registration | undefined = await this.store.get(activity.actor);
        if (previous?.registrationUri === registrationUri) await this.remove(ctx, activity.actor);
      }
    },
    // For the registrations made before the agent had an inbox, or if an activity was lost
    async check(ctx) {
      const { webId } = ctx.params;
      const registrationUri = await this.findRegistrationUri(ctx, await this.fetchStorage(webId));
      if (registrationUri) return this.save(ctx, webId, registrationUri, { silent: true });
      await this.remove(ctx, webId);
      return null;
    }
  }
};

export default RegistrationsService;
