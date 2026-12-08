import { ControlledContainerMixin, arrayOf, getDatasetFromUri, getId } from '@semapps/ldp';
import { MIME_TYPES } from '@semapps/mime-types';
import AgentRegistrationsMixin from '../../../mixins/agent-registrations.ts';
import { arraysEqual } from '../../../utils.ts';
import { ServiceSchema } from 'moleculer';

const AppRegistrationsSchema = {
  name: 'app-registrations' as const,
  // @ts-expect-error TS(2322): Type '{ settings: { path: null; acceptedTypes: nul... Remove this comment to see the full error message
  mixins: [ControlledContainerMixin, AgentRegistrationsMixin],
  settings: {
    acceptedTypes: ['interop:ApplicationRegistration'],
    excludeFromMirror: true,
    activateTombstones: false,
    typeIndex: 'private'
  },
  actions: {
    getSpecialRights: {
      // Returns undefined in specialRights if the application is not registered
      cache: { keys: ['podWebId', 'appUri'] },
      async handler(ctx) {
        const { podWebId, appUri } = ctx.params;
        // The registration may be on another Pod than the one of the request
        // The meta is shared with the caller, so its dataset must be restored
        const { dataset } = ctx.meta;
        try {
          const registration = await this.actions.getForAgent(
            { agentUri: appUri, podWebId },
            { parentCtx: ctx, meta: { dataset: getDatasetFromUri(podWebId) } }
          );
          return { specialRights: registration ? arrayOf(registration['apods:hasSpecialRights']) : undefined };
        } finally {
          ctx.meta.dataset = dataset;
        }
      }
    },
    createOrUpdate: {
      async handler(ctx) {
        const { agentUri, podWebId, specialRightsUris } = ctx.params;

        const appRegistration = await this.actions.getForAgent({ agentUri, podWebId }, { parentCtx: ctx });

        if (appRegistration) {
          if (!arraysEqual(appRegistration['apods:hasSpecialRights'], specialRightsUris)) {
            await this.actions.put(
              {
                resource: {
                  ...appRegistration,
                  'interop:updatedAt': new Date().toISOString(),
                  'apods:hasSpecialRights': specialRightsUris
                },
                contentType: MIME_TYPES.JSON
              },
              { parentCtx: ctx }
            );
          }

          return getId(appRegistration);
        } else {
          const appRegistrationUri = await this.actions.post(
            {
              resource: {
                type: 'interop:ApplicationRegistration',
                'interop:registeredBy': podWebId,
                'interop:registeredWith': await ctx.call('auth-agent.getResourceUri', { webId: podWebId }),
                'interop:registeredAt': new Date().toISOString(),
                'interop:updatedAt': new Date().toISOString(),
                'interop:registeredAgent': agentUri,
                'apods:hasSpecialRights': specialRightsUris
              },
              contentType: MIME_TYPES.JSON
            },
            { parentCtx: ctx }
          );

          return appRegistrationUri;
        }
      }
    }
  },
  methods: {
    async cleanSpecialRightsCache() {
      if (this.broker.cacher) await this.broker.cacher.clean(`${this.name}.getSpecialRights:**`);
    }
  },
  hooks: {
    after: {
      async post(ctx, res) {
        const appUri = ctx.params.resource['interop:registeredAgent'];
        const webId = ctx.params.resource['interop:registeredBy'];

        // Keep in cache the Application resource. This is useful to:
        // - Display the application details in the app store even if it's offline
        // - Known when the app must be upgraded by comparing the dc:modified predicate
        await ctx.call('ldp.remote.store', { resourceUri: appUri, webId });
        await ctx.call('applications.attach', { resourceUri: appUri, webId });
        await this.cleanSpecialRightsCache();

        return res;
      },
      async put(ctx, res) {
        // Update the Application resource kept in cache
        const appUri = ctx.params.resource['interop:registeredAgent'];
        const webId = ctx.params.resource['interop:registeredBy'];
        await ctx.call('ldp.remote.store', { resourceUri: appUri, webId });
        await this.cleanSpecialRightsCache();

        return res;
      },
      async patch(ctx, res) {
        const { resourceUri } = res;

        // Update the Application resource kept in cache
        const appRegistration = await this.actions.get({ resourceUri, webId: 'system' }, { parentCtx: ctx });
        const appUri = appRegistration['interop:registeredAgent'];
        const webId = appRegistration['interop:registeredBy'];
        await ctx.call('ldp.remote.store', { resourceUri: appUri, webId });
        await this.cleanSpecialRightsCache();

        return res;
      },
      async delete(ctx, res) {
        // Delete Application resource kept in cache
        const appUri = res.oldData['interop:registeredAgent'];
        await ctx.call('applications.delete', { resourceUri: appUri });
        await this.cleanSpecialRightsCache();

        return res;
      }
    }
  }
} satisfies ServiceSchema;

export default AppRegistrationsSchema;

declare global {
  export namespace Moleculer {
    export interface AllServices {
      [AppRegistrationsSchema.name]: typeof AppRegistrationsSchema;
    }
  }
}
