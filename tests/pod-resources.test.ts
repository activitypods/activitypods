import urlJoin from 'url-join';
import { MIME_TYPES } from '@semapps/mime-types';
import rdf from '@rdfjs/data-model';
import { connectPodProvider, clearAllData, installApp } from './initialize.ts';
import { startTestAgent } from './test-app.ts';
import exampleManifest from './apps/example.manifest.ts';
jest.setTimeout(80000);
const NUM_PODS = 2;
const APP_SERVER_BASE_URL = 'http://localhost:3001';
const APP_URI = urlJoin(APP_SERVER_BASE_URL, 'app.json');

describe('Test Pod resources handling', () => {
  let actors: any = [],
    podProvider: any,
    alice: any,
    bob: any,
    appServer: any,
    aliceEventUri,
    bobEventUri: any,
    bobNoteUri: any;

  beforeAll(async () => {
    await clearAllData();

    podProvider = await connectPodProvider();

    appServer = await startTestAgent({ port: 3001, manifest: exampleManifest });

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
    bob = actors[2];

    await installApp(alice, APP_URI);
    await installApp(bob, APP_URI);
  }, 120000);

  afterAll(async () => {
    await appServer.stop();
    await podProvider.stop();
  });

  test('Get local data through app', async () => {
    aliceEventUri = await alice.call('ldp.container.post', {
      containerUri: urlJoin(alice.id, 'data/as/event'),
      resource: {
        type: 'Event',
        name: 'Birthday party !'
      },
      contentType: MIME_TYPES.JSON
    });

    await expect(
      appServer.call('pod-resources.get', {
        resourceUri: aliceEventUri,
        webId: alice.id
      })
    ).resolves.toMatchObject({
      type: 'Event',
      name: 'Birthday party !'
    });
  });

  test('Get remote data through app', async () => {
    bobEventUri = await bob.call('ldp.container.post', {
      containerUri: urlJoin(bob.id, 'data/as/event'),
      resource: {
        type: 'Event',
        name: 'Vegan barbecue'
      },
      contentType: MIME_TYPES.JSON
    });

    // Alice hasn't right (yet) to see Bob event
    await expect(
      appServer.call('pod-resources.get', {
        resourceUri: bobEventUri,
        webId: alice.id
      })
    ).rejects.toMatchObject({ code: 403 });

    await bob.call('webacl.resource.addRights', {
      resourceUri: bobEventUri,
      additionalRights: {
        user: {
          uri: alice.id,
          read: true
        }
      }
    });

    await expect(
      appServer.call('pod-resources.get', {
        resourceUri: bobEventUri,
        webId: alice.id
      })
    ).resolves.toMatchObject({
      type: 'Event',
      name: 'Vegan barbecue'
    });
  });

  test('Post a resource and get its URI', async () => {
    const resourceUri = await appServer.call('pod-resources.post', {
      containerUri: urlJoin(alice.id, 'data/as/event'),
      resource: {
        type: 'Event',
        name: 'Picnic'
      },
      webId: alice.id
    });

    expect(resourceUri).toMatch(new RegExp(`^${urlJoin(alice.id, 'data')}`));
  });

  test('Cannot post to non-container', async () => {
    await expect(
      appServer.call('pod-resources.post', {
        resource: {
          id: alice.id + '/sparql',
          hackMe: 'if you can ?'
        },
        webId: alice.id
      })
    ).rejects.toThrow();
  });

  test('Cannot get data not registered by app', async () => {
    await bob.call('ldp.registry.register', {
      acceptedTypes: 'as:Note'
    });

    bobNoteUri = await bob.call('ldp.container.post', {
      containerUri: urlJoin(bob.id, 'data/as/note'),
      resource: {
        type: 'Note',
        name: 'Note to myself'
      },
      contentType: MIME_TYPES.JSON
    });

    await bob.call('webacl.resource.addRights', {
      resourceUri: bobNoteUri,
      additionalRights: {
        user: {
          uri: alice.id,
          read: true
        }
      },
      contentType: MIME_TYPES.JSON
    });

    // Bob's note is shared with Alice, but the app has not registered as:Note
    await expect(
      appServer.call('pod-resources.get', {
        resourceUri: bobNoteUri,
        webId: alice.id
      })
    ).rejects.toMatchObject({ code: 403 });
  });

  test('PUT data registered by app', async () => {
    await bob.call('webacl.resource.addRights', {
      resourceUri: bobEventUri,
      additionalRights: {
        user: {
          uri: alice.id,
          write: true
        }
      },
      contentType: MIME_TYPES.JSON
    });

    await expect(
      appServer.call('pod-resources.put', {
        resource: {
          id: bobEventUri,
          type: 'Event',
          name: 'Vegan (and vegetarian) barbecue'
        },
        webId: alice.id
      })
    ).resolves.not.toThrow();

    await expect(
      appServer.call('pod-resources.get', {
        resourceUri: bobEventUri,
        webId: alice.id
      })
    ).resolves.toMatchObject({
      type: 'Event',
      name: 'Vegan (and vegetarian) barbecue'
    });
  });

  test('Cannot PUT data not registered by app', async () => {
    await bob.call('webacl.resource.addRights', {
      resourceUri: bobNoteUri,
      additionalRights: {
        user: {
          uri: alice.id,
          write: true
        }
      },
      contentType: MIME_TYPES.JSON
    });

    // Bob gave write permission to Alice, but the app has not registered as:Note
    await expect(
      appServer.call('pod-resources.put', {
        resource: {
          id: bobNoteUri,
          type: 'Note',
          name: 'Note to myself... and my friends !'
        },
        webId: alice.id
      })
    ).rejects.toMatchObject({ code: 403 });
  });

  test('PATCH data registered by app', async () => {
    await expect(
      appServer.call('pod-resources.patch', {
        resourceUri: bobEventUri,
        triplesToAdd: [
          rdf.quad(
            rdf.namedNode(bobEventUri),
            rdf.namedNode('https://www.w3.org/ns/activitystreams#summary'),
            rdf.literal('A super-powerful AI-generated summary')
          )
        ],
        webId: alice.id
      })
    ).resolves.not.toThrow();

    await expect(
      appServer.call('pod-resources.get', {
        resourceUri: bobEventUri,
        webId: alice.id
      })
    ).resolves.toMatchObject({
      type: 'Event',
      name: 'Vegan (and vegetarian) barbecue',
      summary: 'A super-powerful AI-generated summary'
    });
  });

  test('DELETE data registered by app', async () => {
    // Alice has write permission on Bob's event
    await expect(
      appServer.call('pod-resources.delete', {
        resourceUri: bobEventUri,
        webId: alice.id
      })
    ).resolves.toBeUndefined();

    await expect(
      appServer.call('pod-resources.get', {
        resourceUri: bobEventUri,
        webId: alice.id
      })
    ).rejects.toMatchObject({ code: 404 });
  });
});
