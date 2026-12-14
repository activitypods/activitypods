import { connectPodProvider, clearAllData } from './initialize.ts';
jest.setTimeout(80000);

describe('Test password reset', () => {
  let podProvider: any, webId: any;

  beforeAll(async () => {
    await clearAllData();
    podProvider = await connectPodProvider();
    ({ webId } = await podProvider.call('auth.signup', require('./data/actor1.json')));
  }, 80000);

  afterAll(async () => {
    await podProvider.stop();
  });

  test('Private profile is created with the given name', async () => {
    const actor = await podProvider.call(
      'activitypub.actor.awaitCreateComplete',
      { actorUri: webId, additionalKeys: ['url'] },
      { meta: { dataset: 'alice' } }
    );
    const profile = await podProvider.call(
      'ldp.resource.get',
      { resourceUri: actor.url, accept: 'application/ld+json' },
      { meta: { webId, dataset: 'alice' } }
    );
    expect(profile['vcard:given-name']).toBe('Alice');
    expect(profile['skos:prefLabel']).toBe('Private profile, visible to my contacts');
  });

  test('Unknown accounts are not revealed', async () => {
    await expect(podProvider.call('auth.resetPassword', { username: 'bob' })).resolves.toBeUndefined();
    await expect(podProvider.call('auth.resetPassword', { username: 'bob@test.com' })).resolves.toBeUndefined();
  });

  test('New password is set with the token only and logs the user in', async () => {
    const token = await podProvider.call('auth.account.generateResetPasswordToken', { webId });

    await expect(podProvider.call('auth.setNewPassword', { token, password: 'short' })).rejects.toThrow(
      'password.too-short'
    );

    const result = await podProvider.call('auth.setNewPassword', { token, password: 'new password' });
    expect(result.webId).toBe(webId);
    expect(result.token).toBeDefined();

    await expect(
      podProvider.call('auth.login', { username: 'alice', password: 'new password' })
    ).resolves.toMatchObject({ webId });
    await expect(podProvider.call('auth.login', { username: 'alice', password: 'Test1test' })).rejects.toThrow();
  });

  test('A token can only be used once', async () => {
    const token = await podProvider.call('auth.account.generateResetPasswordToken', { webId });
    await podProvider.call('auth.setNewPassword', { token, password: 'another password' });
    await expect(podProvider.call('auth.setNewPassword', { token, password: 'third password' })).rejects.toThrow(
      'token.invalid'
    );
  });
});
