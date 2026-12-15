import urlJoin from 'url-join';
import fetch from 'node-fetch';
import { connectPodProvider, clearAllData, installApp } from './initialize.ts';
import startTestApp from './test-app.ts';
import exampleManifest from './apps/example.manifest.ts';
import { fetchServer, tryUntilTimeout } from './utils.ts';
import { delay } from '@semapps/ldp';
jest.setTimeout(110_000);
const POD_SERVER_BASE_URL = 'http://localhost:3000';
const APP_SERVER_BASE_URL = 'http://localhost:3001';
const APP_URI = urlJoin(APP_SERVER_BASE_URL, 'app.json');

describe('Test app installation', () => {
  let podProvider: any, alice: any, appServer: any, webhookChannelSubscriptionUrl: any, webhookChannelUri: any;

  beforeAll(async () => {
    await clearAllData();

    podProvider = await connectPodProvider();

    appServer = await startTestApp({ port: 3001, manifest: exampleManifest });

    const actorData = require(`./data/actor1.json`);
    const { webId } = await podProvider.call('auth.signup', actorData);
    alice = await podProvider.call(
      'activitypub.actor.awaitCreateComplete',
      {
        actorUri: webId,
        additionalKeys: ['url']
      },
      { meta: { dataset: actorData.username } }
    );
    alice.call = (actionName: any, params: any, options = {}) =>
      podProvider.call(actionName, params, {
        ...options,
        meta: { ...options.meta, webId, dataset: alice.preferredUsername }
      });

    await installApp(alice, APP_URI);
  }, 110_000);

  afterAll(async () => {
    podProvider.stop();
    appServer.stop();
  });

  test('Webhook channel is available', async () => {
    const { json: storage } = await fetchServer(urlJoin(POD_SERVER_BASE_URL, '.well-known/solid'));

    expect(storage.type).toBe('pim:Storage');
    expect(storage['notify:subscription']).toHaveLength(2);

    webhookChannelSubscriptionUrl = storage['notify:subscription'].find((uri: any) =>
      uri.includes('/WebhookChannel2023')
    );

    const { json: webhookChannelSubscription } = await fetchServer(webhookChannelSubscriptionUrl);

    expect(webhookChannelSubscription).toMatchObject({
      'notify:channelType': 'notify:WebhookChannel2023',
      'notify:feature': expect.arrayContaining(['notify:endAt', 'notify:rate', 'notify:startAt', 'notify:state'])
    });
  });

  test('Cannot create webhook channel without read rights', async () => {
    // Alice profile is not public
    const { status } = await fetchServer(webhookChannelSubscriptionUrl, {
      method: 'POST',
      headers: new fetch.Headers({ 'Content-Type': 'application/ld+json' }),
      body: {
        '@context': {
          notify: 'http://www.w3.org/ns/solid/notifications#'
        },
        '@type': 'notify:WebhookChannel2023',
        'notify:topic': alice.url,
        'notify:sendTo': urlJoin(APP_SERVER_BASE_URL, 'fake-webhook')
      }
    });

    expect(status).toBe(403);
  });

  test('Cannot create webhook channel for unexisting resources', async () => {
    const { status } = await fetchServer(webhookChannelSubscriptionUrl, {
      method: 'POST',
      headers: new fetch.Headers({ 'Content-Type': 'application/ld+json' }),
      body: {
        '@context': {
          notify: 'http://www.w3.org/ns/solid/notifications#'
        },
        '@type': 'notify:WebhookChannel2023',
        'notify:topic': `${alice.url}-unexisting`,
        'notify:sendTo': urlJoin(APP_SERVER_BASE_URL, 'fake-webhook')
      }
    });

    expect(status).toBe(400);
  });

  test('Create webhook channel as registered app', async () => {
    const response = await appServer.fetch(webhookChannelSubscriptionUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/ld+json', Accept: 'application/ld+json' },
      body: JSON.stringify({
        '@context': {
          notify: 'http://www.w3.org/ns/solid/notifications#'
        },
        '@type': 'notify:WebhookChannel2023',
        'notify:topic': alice.outbox,
        'notify:sendTo': urlJoin(APP_SERVER_BASE_URL, 'fake-webhook')
      })
    });
    const body = await response.json();

    webhookChannelUri = body.id;

    const webhookChannelContainer = await alice.call('solid-notifications.provider.webhook.getContainerUri', {
      webId: alice.id
    });
    await expect(
      alice.call('ldp.container.includes', {
        containerUri: webhookChannelContainer,
        resourceUri: webhookChannelUri
      })
    ).resolves.toBeTruthy();

    expect(body).toMatchObject({
      type: 'notify:WebhookChannel2023',
      'notify:topic': alice.outbox,
      'notify:sendTo': urlJoin(APP_SERVER_BASE_URL, 'fake-webhook')
    });
  });

  test('Listen to Alice outbox', async () => {
    const activity = await alice.call('activitypub.outbox.post', {
      collectionUri: alice.outbox,
      type: 'Event',
      content: 'Birthday party !'
    });

    await tryUntilTimeout(async () => {
      expect(appServer.notifications).toHaveLength(1);
    }, 10000);

    expect(appServer.notifications[0]).toMatchObject({ path: '/fake-webhook' });
    expect(appServer.notifications[0].body).toMatchObject({
      '@context': ['https://www.w3.org/ns/activitystreams', 'https://www.w3.org/ns/solid/notifications-context/v1'],
      type: 'Add',
      object: activity.id || activity['@id'],
      target: alice.outbox
    });
  });

  test('Delete webhook channel', async () => {
    const response = await appServer.fetch(webhookChannelUri, { method: 'DELETE' });

    expect(response.status).toBe(204);

    await alice.call('activitypub.outbox.post', {
      collectionUri: alice.outbox,
      type: 'Event',
      content: 'Birthday party 2 !'
    });

    await delay(5000);

    expect(appServer.notifications).toHaveLength(1);
  });
});
