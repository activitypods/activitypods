import path from 'node:path';
import urlJoin from 'url-join';
import { getDatasetFromUri } from '@semapps/ldp';
import { MIME_TYPES } from '@semapps/mime-types';
import { throw403 } from '@semapps/middlewares';
import { VC_API_PATH } from '@semapps/crypto';
import { ServiceSchema } from 'moleculer';

const GENERATOR = 'https://www.w3.org/ns/activitystreams#generator';

// The credentials issued by the applications with the apods:IssueCredentials special right
const AppCredentialsService = {
  name: 'app-credentials' as const,
  dependencies: ['api', 'ldp', 'crypto.vc.issuer.credential-container'],
  async started() {
    this.baseUrl = await this.broker.call('ldp.getBaseUrl');
    const basePath = await this.broker.call('ldp.getBasePath');
    await this.broker.call('api.addRoute', {
      route: {
        name: 'app-credentials',
        path: path.join(basePath, '/:username([^/.][^/]+)', VC_API_PATH, 'credentials'),
        authentication: true,
        aliases: {
          'GET /': 'app-credentials.list'
        }
      }
    });
  },
  actions: {
    list: {
      params: {
        username: { type: 'string' }
      },
      async handler(ctx) {
        const podWebId = urlJoin(this.baseUrl, ctx.params.username);
        if (ctx.meta.webId !== podWebId || !ctx.meta.clientId) {
          throw403('Only the applications may list the credentials they issued');
        }

        const results = await ctx.call('triplestore.query', {
          query: `
            PREFIX cred: <https://www.w3.org/2018/credentials#>
            SELECT ?credential
            WHERE {
              GRAPH ?credential {
                ?credential a cred:VerifiableCredential ;
                  cred:issuer <${podWebId}> ;
                  <${GENERATOR}> <${ctx.meta.clientId}> .
              }
            }
          `,
          accept: MIME_TYPES.JSON,
          dataset: getDatasetFromUri(podWebId),
          webId: 'system'
        });

        const credentials = [];
        for (const { credential } of results) {
          credentials.push(
            await ctx.call('crypto.vc.issuer.credential-container.get', {
              resourceUri: credential.value,
              accept: MIME_TYPES.JSON,
              webId: 'system'
            })
          );
        }
        return credentials;
      }
    },

    getIssuingApp: {
      async handler(ctx) {
        const { resourceUri } = ctx.params;
        const results = await ctx.call('triplestore.query', {
          query: `SELECT ?app WHERE { GRAPH <${resourceUri}> { <${resourceUri}> <${GENERATOR}> ?app } }`,
          accept: MIME_TYPES.JSON,
          dataset: getDatasetFromUri(resourceUri),
          webId: 'system'
        });
        return results[0]?.app?.value;
      }
    }
  }
} satisfies ServiceSchema;

export default AppCredentialsService;

declare global {
  export namespace Moleculer {
    export interface AllServices {
      [AppCredentialsService.name]: typeof AppCredentialsService;
    }
  }
}
