import urlJoin from 'url-join';
import { MIME_TYPES } from '@semapps/mime-types';
import { PodCollectionsHandlerMixin } from '../app-framework/agent/src/index.ts';
import { connectPodProvider, clearAllData, installApp } from './initialize.ts';
import { startTestAgent } from './test-app.ts';
import exampleManifest from './apps/example.manifest.ts';
import example2Manifest from './apps/example2.manifest.ts';
import * as CONFIG from './config.ts';
jest.setTimeout(100000);
const NUM_PODS = 1;
const APP_SERVER_BASE_URL = 'http://localhost:3001';
const APP_URI = urlJoin(APP_SERVER_BASE_URL, 'app.json');
const APP2_SERVER_BASE_URL = 'http://localhost:3002';
const APP2_URI = urlJoin(APP2_SERVER_BASE_URL, 'app.json');

describe('Test Pod WAC groups handling', () => {
  let actors: any = [],
    podProvider: any,
    alice: any,
    appServer: any,
    app2Server: any;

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
  }, 100000);

  afterAll(async () => {
    await podProvider.stop();
    await appServer.stop();
    await app2Server.stop();
  });

  test('Create WAC group with apods:CreateWacGroup permission', async () => {
    await expect(
      appServer.call('pod-wac-groups.create', {
        groupSlug: 'my-group',
        webId: alice.id
      })
    ).resolves.toBe('http://localhost:3000/_groups/alice/my-group');

    await expect(
      appServer.call('pod-wac-groups.get', {
        groupSlug: 'my-group',
        webId: alice.id
      })
    ).resolves.toHaveLength(0);

    await expect(
      appServer.call('pod-wac-groups.list', {
        webId: alice.id
      })
    ).resolves.toContain('http://localhost:3000/_groups/alice/my-group');
  });

  test('Add permission without apods:CreateWacGroup permission', async () => {
    await expect(
      app2Server.call('pod-wac-groups.create', {
        groupSlug: 'my-other-group',
        webId: alice.id
      })
    ).rejects.toMatchObject({ code: 403 });
  });

  test('Add members to WAC group', async () => {
    await expect(
      appServer.call('pod-wac-groups.addMember', {
        groupSlug: 'my-group',
        memberUri: 'http://localhost:3000/bob',
        webId: alice.id
      })
    ).resolves.toBeUndefined();

    await expect(
      appServer.call('pod-wac-groups.get', {
        groupSlug: 'my-group',
        webId: alice.id
      })
    ).resolves.toContain('http://localhost:3000/bob');
  });

  test('Remove members from WAC group', async () => {
    await expect(
      appServer.call('pod-wac-groups.removeMember', {
        groupSlug: 'my-group',
        memberUri: 'http://localhost:3000/bob',
        webId: alice.id
      })
    ).resolves.toBeUndefined();

    await expect(
      appServer.call('pod-wac-groups.get', {
        groupSlug: 'my-group',
        webId: alice.id
      })
    ).resolves.toHaveLength(0);
  });

  test('Delete WAC group', async () => {
    await expect(
      appServer.call('pod-wac-groups.delete', {
        groupSlug: 'my-group',
        webId: alice.id
      })
    ).resolves.toBeUndefined();

    await expect(
      appServer.call('pod-wac-groups.get', {
        groupSlug: 'my-group',
        webId: alice.id
      })
    ).rejects.toMatchObject({ code: 404 });
  });

  describe('Collections with a WAC group', () => {
    let eventUri: string, collectionUri: string, groupUri: string;

    beforeAll(async () => {
      appServer.broker.createService({
        name: 'attendees',
        mixins: [PodCollectionsHandlerMixin],
        settings: {
          shapeTreeUri: urlJoin(CONFIG.SHAPE_REPOSITORY_URL, 'shapetrees/as/Event'),
          attachPredicate: 'http://activitypods.org/ns/core#attendees',
          collectionOptions: { ordered: false, summary: 'Attendees' },
          createWacGroup: true
        }
      });
      await appServer.broker.waitForServices(['attendees']);

      eventUri = await alice.call('ldp.container.post', {
        containerUri: urlJoin(alice.id, 'data/as/event'),
        resource: { type: 'Event', name: 'Birthday party' },
        contentType: MIME_TYPES.JSON
      });
    });

    test('A WAC group is created with the collection', async () => {
      collectionUri = await appServer.call('attendees.createAndAttach', { resourceUri: eventUri, webId: alice.id });
      groupUri = await appServer.call('pod-wac-groups.getUriFromCollectionUri', { collectionUri });
      expect(groupUri).toBe(collectionUri.replace('http://localhost:3000/', 'http://localhost:3000/_groups/'));

      await expect(appServer.call('pod-wac-groups.get', { groupUri, webId: alice.id })).resolves.toHaveLength(0);

      // The collection is found from the resource
      const event = await appServer.call('pod-resources.get', { resourceUri: eventUri, webId: alice.id });
      await expect(appServer.call('attendees.getCollectionUriFromResource', { resource: event })).resolves.toBe(
        collectionUri
      );
    });

    test('The members of the WAC group follow the items of the collection', async () => {
      await appServer.call('attendees.add', { collectionUri, itemUri: 'http://localhost:3000/bob', webId: alice.id });
      await expect(appServer.call('pod-wac-groups.get', { groupUri, webId: alice.id })).resolves.toContain(
        'http://localhost:3000/bob'
      );

      await appServer.call('attendees.remove', {
        collectionUri,
        itemUri: 'http://localhost:3000/bob',
        webId: alice.id
      });
      await expect(appServer.call('pod-wac-groups.get', { groupUri, webId: alice.id })).resolves.toHaveLength(0);
    });

    test('The WAC group is deleted with the collection', async () => {
      await appServer.call('attendees.deleteAndDetach', { resourceUri: eventUri, webId: alice.id });
      await expect(appServer.call('pod-wac-groups.get', { groupUri, webId: alice.id })).rejects.toMatchObject({
        code: 404
      });
    });
  });
});
