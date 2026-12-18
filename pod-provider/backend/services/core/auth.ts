import path from 'path';
import urlJoin from 'url-join';
import { AuthLocalService } from '@semapps/auth';
import * as CONFIG from '../../config/config.ts';
import transport from '../../config/transport.ts';
import { Errors, ServiceSchema } from 'moleculer';

const { MoleculerError } = Errors;

const Schema = {
  // @ts-expect-error TS(2322): Type '{ name: "auth"; mixins: { settings: { baseUr... Remove this comment to see the full error message
  mixins: [AuthLocalService],
  settings: {
    baseUrl: CONFIG.BASE_URL,
    jwtPath: path.resolve(__dirname, '../../jwt'),
    accountsDataset: CONFIG.AUTH_ACCOUNTS_DATASET,
    reservedUsernames: CONFIG.AUTH_RESERVED_USER_NAMES,
    minPasswordLength: 8, // Same as frontend requirement
    minUsernameLength: 2,
    webIdSelection: ['nick', 'schema:knowsLanguage'],
    accountData: { version: CONFIG.DATA_VERSION },
    formUrl: CONFIG.FRONTEND_URL ? urlJoin(CONFIG.FRONTEND_URL, 'login') : undefined,
    podProvider: true,
    mail: {
      from: `${CONFIG.FROM_NAME} <${CONFIG.FROM_EMAIL}>`,
      transport,
      defaults: {
        locale: CONFIG.DEFAULT_LOCALE,
        frontUrl: CONFIG.FRONTEND_URL
      }
    }
  },
  actions: {
    // Accept a username or an email, and don't tell if the account exists
    resetPassword: {
      async handler(ctx) {
        const { username } = ctx.params;
        if (!username) throw new MoleculerError('username.missing', 400, 'BAD_REQUEST');

        const account = username.includes('@')
          ? await ctx.call('auth.account.findByEmail', { email: username.trim() })
          : await ctx.call('auth.account.findByUsername', { username: username.trim().toLowerCase() });
        if (!account || account.deletedAt) return;

        const token = await ctx.call('auth.account.generateResetPasswordToken', { webId: account.webId });
        await ctx.call('auth.mail.sendResetPasswordEmail', { account, token });
      }
    },
    // The account is found with the token, and the user is logged in
    setNewPassword: {
      async handler(ctx) {
        const { token, password } = ctx.params;
        if (!token) throw new MoleculerError('token.invalid', 400, 'BAD_REQUEST');
        if (!password || password.length < this.settings.minPasswordLength)
          throw new MoleculerError('password.too-short', 400, 'BAD_REQUEST');

        const [account] = await ctx.call('auth.account.find', { query: { resetPasswordToken: token } });
        if (!account) throw new MoleculerError('token.invalid', 400, 'BAD_REQUEST');

        await ctx.call('auth.account.setNewPassword', { webId: account.webId, token, password });

        ctx.emit(
          'auth.connected',
          { webId: account.webId, accountData: account },
          { meta: { webId: null, dataset: null } }
        );

        return {
          token: await ctx.call('auth.jwt.generateServerSignedToken', { payload: { webId: account.webId } }),
          webId: account.webId
        };
      }
    }
  },
  hooks: {
    after: {
      async signup(ctx, res) {
        const { webId } = res;

        await ctx.call('auth-agent.waitForResourceCreation', { webId });
        await ctx.call('agent-registry.waitForResourceCreation', { webId });
        await ctx.call('auth-registry.waitForResourceCreation', { webId });
        await ctx.call('data-registry.waitForResourceCreation', { webId });

        await ctx.call('activitypub.actor.awaitCreateComplete', {
          actorUri: webId,
          additionalKeys: [
            'pim:storage',
            'pim:preferencesFile',
            'interop:hasAuthorizationAgent',
            'interop:hasRegistrySet',
            'solid:publicTypeIndex'
          ]
        });

        // Wait until all data and type registrations are created
        // This is necessary for the data provider to be able to load all containers
        await ctx.call('data-registry.awaitCreateComplete', { webId });
        await ctx.call('type-indexes.awaitCreateComplete', { webId });

        return res;
      }
    }
  }
} satisfies Partial<ServiceSchema>;

export default Schema;
