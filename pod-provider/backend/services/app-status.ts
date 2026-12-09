const { MoleculerError } = require('moleculer').Errors;
import { arrayOf, getDatasetFromUri } from '@semapps/ldp';
import * as CONFIG from '../config/config.ts';
import { arraysEqual } from '../utils.ts';
import { ServiceSchema } from 'moleculer';

const AppStatusService = {
  name: 'app-status' as const,
  dependencies: ['api'],
  started() {
    this.broker.call('api.addRoute', {
      route: {
        name: 'app-status',
        path: '/.well-known/app-status',
        authentication: true,
        aliases: {
          'GET /': 'app-status.get'
        }
      }
    });
  },
  actions: {
    get: {
      async handler(ctx) {
        let onlineBackend = true,
          remoteAppData;

        // Ensure appUri is not an internal URL
        if (ctx.params.appUri && ctx.params.appUri.startsWith(CONFIG.BASE_URL)) {
          throw new MoleculerError(`Invalid application URL`, 400, 'BAD_REQUEST');
        }

        const appUri = ctx.meta.clientId || ctx.params.appUri;
        let webId = ctx.meta.webId;

        // Status of the app on a group, for its members with the ManageAccess right
        const podWebId = ctx.params.podWebId || ctx.params.podOwner;
        if (!ctx.meta.clientId && podWebId && podWebId !== webId) {
          const account = await ctx.call('auth.account.findByWebId', { webId: podWebId });
          const hasRight =
            account?.group &&
            (await ctx.call('role-registrations.hasSpecialRight', {
              groupWebId: podWebId,
              agentUri: webId,
              right: 'interop:ManageAccess'
            }));
          if (!hasRight)
            throw new MoleculerError('You need the interop:ManageAccess right on this group', 403, 'FORBIDDEN');
          webId = podWebId;
        }

        ctx.meta.dataset = getDatasetFromUri(webId);

        const installed = await ctx.call('app-registrations.isRegistered', { agentUri: appUri, podWebId: webId });

        const localAppData = installed && (await ctx.call('ldp.remote.getStored', { resourceUri: appUri, webId }));

        try {
          remoteAppData = await ctx.call('ldp.remote.getNetwork', { resourceUri: appUri, webId });
        } catch (e) {
          onlineBackend = false;
        }

        const webhookChannels = installed
          ? await ctx.call('solid-notifications.provider.webhook.getAppChannels', { appUri, webId })
          : undefined;

        // A upgrade is needed if the needs have changed, or if the user joined a group used by the app
        const upgradeNeeded =
          onlineBackend &&
          installed &&
          ((!arraysEqual(localAppData['interop:hasAccessNeedGroup'], remoteAppData['interop:hasAccessNeedGroup']) &&
            (await ctx.call('registration-endpoint.hasChangedNeeds', {
              appUri,
              webId,
              previousGroups: arrayOf(localAppData['interop:hasAccessNeedGroup'])
            }))) ||
            (webId === ctx.meta.webId &&
              (await ctx.call('registration-endpoint.hasMissingGroupAccess', { appUri, webId }))));

        return {
          onlineBackend,
          installed,
          upgradeNeeded,
          webhookChannels
        };
      }
    }
  }
} satisfies ServiceSchema;

export default AppStatusService;

declare global {
  export namespace Moleculer {
    export interface AllServices {
      [AppStatusService.name]: typeof AppStatusService;
    }
  }
}
