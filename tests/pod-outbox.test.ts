import urlJoin from 'url-join';
import { MIME_TYPES } from '@semapps/mime-types';
import { connectPodProvider, clearAllData, installApp } from './initialize.ts';
import { startTestAgent } from './test-app.ts';
import exampleManifest from './apps/example.manifest.ts';
import example2Manifest from './apps/example2.manifest.ts';
import { OBJECT_TYPES, ACTIVITY_TYPES } from '@semapps/activitypub';
jest.setTimeout(120000);
const NUM_PODS = 1;
const APP_SERVER_BASE_URL = 'http://localhost:3001';
const APP_URI = urlJoin(APP_SERVER_BASE_URL, 'app.json');
const APP2_SERVER_BASE_URL = 'http://localhost:3002';
const APP2_URI = urlJoin(APP2_SERVER_BASE_URL, 'app.json');

describe('Test Pod outbox posting', () => {
  let actors: any = [],
    podProvider: any,
    alice: any,
    appServer: any,
    app2Server: any,
    noteUri: any;

  beforeAll(async () => {
    await clearAllData();

    podProvider = await connectPodProvider();

    appServer = await startTestAgent({ port: 3001, manifest: exampleManifest });
    app2Server = await startTestAgent({ port: 3002, manifest: example2Manifest });

    for (let i = 1; i <= NUM_PODS; i++) {
      const actorData = require(`./data/actor${i}.json`);
      const { webId } = await podProvider.call('auth.signup', actorData);
      actors[i] = await podProvider.call(
        'activitypub.actor.awaitCreateComplete',
        {
          actorUri: webId,
          additionalKeys: ['url']
        },
        { meta: { dataset: actorData.username } }
      );
      actors[i].call = (actionName: any, params: any, options = {}) =>
        podProvider.call(actionName, params, {
          ...options,
          meta: { ...options.meta, webId, dataset: actors[i].preferredUsername }
        });
    }

    alice = actors[1];

    await installApp(alice, APP_URI);
    await installApp(alice, APP2_URI);
  }, 120000);

  afterAll(async () => {
    await podProvider.stop();
    await appServer.stop();
    await app2Server.stop();
  });

  test('Post activity as user', async () => {
    const activityUri = await appServer.call('pod-outbox.post', {
      activity: {
        type: ACTIVITY_TYPES.LIKE,
        object: alice.id,
        summary: 'Liking yourself is good'
      },
      webId: alice.id
    });

    expect(activityUri).toMatch(alice.id);

    // Generator has been added
    await expect(
      appServer.call('pod-resources.get', {
        resourceUri: activityUri,
        webId: alice.id
      })
    ).resolves.toMatchObject({
      type: ACTIVITY_TYPES.LIKE,
      actor: alice.id,
      object: alice.id,
      summary: 'Liking yourself is good',
      generator: APP_URI
    });
  });

  test('Post activity as user without permission', async () => {
    // App2 did not request apods:PostOutbox permission
    await expect(
      app2Server.call('pod-outbox.post', {
        activity: {
          type: ACTIVITY_TYPES.LIKE,
          object: alice.id,
          summary: 'Liking yourself is good'
        },
        webId: alice.id
      })
    ).rejects.toMatchObject({ code: 403 });
  });

  test('Create a resource for which I have write permission', async () => {
    const activityUri = await appServer.call('pod-outbox.post', {
      activity: {
        type: ACTIVITY_TYPES.CREATE,
        object: {
          type: OBJECT_TYPES.EVENT,
          name: 'Birthday party'
        }
      },
      webId: alice.id
    });

    expect(activityUri).toMatch(alice.id);

    const activity = await appServer.call('pod-resources.get', {
      resourceUri: activityUri,
      webId: alice.id
    });

    expect(activity).toMatchObject({
      type: ACTIVITY_TYPES.CREATE,
      object: {
        type: OBJECT_TYPES.EVENT,
        name: 'Birthday party'
      },
      generator: APP_URI
    });

    expect(activity.object.id).not.toBeUndefined();

    const event = await appServer.call('pod-resources.get', {
      resourceUri: activity.object.id,
      webId: alice.id
    });

    expect(event).toMatchObject({
      type: OBJECT_TYPES.EVENT,
      name: 'Birthday party'
    });
  });

  test('Create a resource for which app has no write permission', async () => {
    await expect(
      appServer.call('pod-outbox.post', {
        activity: {
          type: ACTIVITY_TYPES.CREATE,
          object: {
            type: OBJECT_TYPES.PLACE,
            name: 'My place'
          }
        },
        webId: alice.id
      })
    ).rejects.toThrow();
  });

  test('Update a resource for which app has no write permission', async () => {
    await alice.call('ldp.registry.register', {
      acceptedTypes: 'as:Note'
    });

    noteUri = await alice.call('ldp.container.post', {
      containerUri: urlJoin(alice.id, 'data/as/note'),
      resource: {
        type: OBJECT_TYPES.NOTE,
        name: 'Note to myself'
      },
      contentType: MIME_TYPES.JSON
    });

    await expect(
      appServer.call('pod-outbox.post', {
        activity: {
          type: ACTIVITY_TYPES.UPDATE,
          object: {
            id: noteUri,
            type: OBJECT_TYPES.NOTE,
            name: 'Note to myself .. and my hackers !'
          }
        },
        webId: alice.id
      })
    ).rejects.toThrow();
  });

  test('Update a resource which does not exist', async () => {
    await expect(
      appServer.call('pod-outbox.post', {
        activity: {
          type: ACTIVITY_TYPES.UPDATE,
          object: {
            id: alice.id + '/data/as/place/does-not-exist',
            type: OBJECT_TYPES.PLACE,
            name: 'My place'
          }
        },
        webId: alice.id
      })
    ).rejects.toThrow();
  });

  test('Delete a resource for which app has no write permission', async () => {
    await expect(
      appServer.call('pod-outbox.post', {
        activity: {
          type: ACTIVITY_TYPES.DELETE,
          object: noteUri
        },
        webId: alice.id
      })
    ).rejects.toThrow();
  });
});
