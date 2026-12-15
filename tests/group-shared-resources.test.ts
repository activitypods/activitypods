import urlJoin from 'url-join';
import waitForExpect from 'wait-for-expect';
import { OBJECT_TYPES } from '@semapps/activitypub';
import { MIME_TYPES } from '@semapps/mime-types';
import { connectPodProvider, clearAllData } from './initialize.ts';
import { arrayOf } from './utils.ts';
import * as CONFIG from './config.ts';
jest.setTimeout(100000);

const PROFILE_SHAPE_TREE = urlJoin(CONFIG.SHAPE_REPOSITORY_URL!, 'shapetrees/as/Profile');
const EVENT_SHAPE_TREE = urlJoin(CONFIG.SHAPE_REPOSITORY_URL!, 'shapetrees/as/Event');

describe('Test resources shared with a group cached in its storage', () => {
  let podProvider: any,
    alice: any,
    bob: any,
    craig: any,
    groupWebId: string,
    groupProfilesUri: string,
    otherProfileUri: string,
    eventUri: string;

  const call = (actor: any, actionName: string, params: any) =>
    podProvider.call(actionName, params, { meta: { webId: actor.id, dataset: actor.preferredUsername } });

  const getGroupProfiles = async () => {
    const container = await podProvider.call(
      'ldp.container.get',
      { containerUri: groupProfilesUri, accept: MIME_TYPES.JSON, webId: alice.id },
      { meta: { dataset: 'acme' } }
    );
    return arrayOf(container['ldp:contains']).map((r: any) => r.id || r['@id'] || r);
  };

  // Whatever the rights, as a resource which cannot be read is skipped from the container
  const isInGroupStorage = (resourceUri: string) =>
    podProvider.call('triplestore.query', {
      query: `ASK { GRAPH <${groupProfilesUri}> { <${groupProfilesUri}> <http://www.w3.org/ns/ldp#contains> <${resourceUri}> } }`,
      accept: MIME_TYPES.JSON,
      webId: 'system',
      dataset: 'acme'
    });

  const getCached = (resourceUri: string) =>
    podProvider.call(
      'ldp.remote.get',
      { resourceUri, strategy: 'cacheOnly', accept: MIME_TYPES.JSON, webId: groupWebId },
      { meta: { dataset: 'acme' } }
    );

  beforeAll(async () => {
    await clearAllData();

    podProvider = await connectPodProvider();

    const actors = [];
    for (let i = 1; i <= 3; i++) {
      const actorData = require(`./data/actor${i}.json`);
      const { webId } = await podProvider.call('auth.signup', actorData);
      actors.push(
        await podProvider.call(
          'activitypub.actor.awaitCreateComplete',
          { actorUri: webId },
          { meta: { dataset: actorData.username } }
        )
      );
    }
    [alice, bob, craig] = actors;

    await call(alice, 'groups.create', { id: 'acme', type: 'foaf:Organization' });
    groupWebId = urlJoin(new URL(alice.id).origin, 'acme');

    groupProfilesUri = await podProvider.call('data-registrations.generateFromShapeTree', {
      shapeTreeUri: PROFILE_SHAPE_TREE,
      podWebId: groupWebId
    });

    const bobProfilesUri = await call(bob, 'data-registrations.generateFromShapeTree', {
      shapeTreeUri: PROFILE_SHAPE_TREE,
      podWebId: bob.id
    });
    otherProfileUri = await call(bob, 'ldp.container.post', {
      containerUri: bobProfilesUri,
      resource: { type: [OBJECT_TYPES.PROFILE, 'vcard:Individual'], 'vcard:given-name': 'Bob (club)' },
      contentType: MIME_TYPES.JSON,
      webId: bob.id
    });

    const eventsUri = await call(craig, 'data-registrations.generateFromShapeTree', {
      shapeTreeUri: EVENT_SHAPE_TREE,
      podWebId: craig.id
    });
    eventUri = await call(craig, 'ldp.container.post', {
      containerUri: eventsUri,
      resource: { type: OBJECT_TYPES.EVENT, name: 'Picnic' },
      contentType: MIME_TYPES.JSON,
      webId: craig.id
    });
  }, 100000);

  afterAll(async () => {
    await podProvider.stop();
  });

  test('A profile shared with the group is cached and attached to its profiles container', async () => {
    await call(bob, 'access-authorizations.addForSingleResource', {
      resourceUri: bob.url,
      grantee: groupWebId,
      accessModes: ['acl:Read'],
      delegationAllowed: true
    });

    await waitForExpect(async () => {
      await expect(getGroupProfiles()).resolves.toContain(bob.url);
    });

    await expect(getCached(bob.url)).resolves.toMatchObject({ 'vcard:given-name': 'Bob' });
  });

  test('Updates of the shared profile are reflected on the cache', async () => {
    const profile = await call(bob, 'ldp.resource.get', {
      resourceUri: bob.url,
      accept: MIME_TYPES.JSON,
      webId: bob.id
    });

    await call(bob, 'ldp.resource.put', {
      resource: { ...profile, 'vcard:given-name': 'Robert' },
      contentType: MIME_TYPES.JSON,
      webId: bob.id
    });

    await waitForExpect(async () => {
      await expect(getCached(bob.url)).resolves.toMatchObject({ 'vcard:given-name': 'Robert' });
    });
  });

  test('Sharing another profile replaces the grant without removing the first profile', async () => {
    await call(bob, 'access-authorizations.addForSingleResource', {
      resourceUri: otherProfileUri,
      grantee: groupWebId,
      accessModes: ['acl:Read'],
      delegationAllowed: true
    });

    await waitForExpect(async () => {
      await expect(getGroupProfiles()).resolves.toEqual(expect.arrayContaining([bob.url, otherProfileUri]));
    });

    // Let the old grant be processed, to be sure the first profile is not removed afterwards
    await new Promise(resolve => setTimeout(resolve, 3000));
    await expect(getGroupProfiles()).resolves.toEqual(expect.arrayContaining([bob.url, otherProfileUri]));
  });

  test('A profile no longer shared is removed from the group storage', async () => {
    await call(bob, 'access-authorizations.removeForSingleResource', {
      resourceUri: otherProfileUri,
      grantee: groupWebId
    });

    await waitForExpect(async () => {
      const profiles = await getGroupProfiles();
      expect(profiles).toContain(bob.url);
      expect(profiles).not.toContain(otherProfileUri);
      await expect(isInGroupStorage(otherProfileUri)).resolves.toBe(false);
    });

    await expect(getCached(otherProfileUri)).rejects.toThrow();

    await call(bob, 'access-authorizations.removeForSingleResource', {
      resourceUri: bob.url,
      grantee: groupWebId
    });

    await waitForExpect(async () => {
      await expect(getGroupProfiles()).resolves.not.toContain(bob.url);
    });

    await expect(getCached(bob.url)).rejects.toThrow();
  });

  test('Members do not see a cached profile the group is not allowed to delegate', async () => {
    await call(craig, 'access-authorizations.addForSingleResource', {
      resourceUri: craig.url,
      grantee: groupWebId,
      accessModes: ['acl:Read']
    });

    await waitForExpect(async () => {
      await expect(getCached(craig.url)).resolves.toBeTruthy();
    });

    await expect(getGroupProfiles()).resolves.not.toContain(craig.url);
  });

  test('A resource is not cached if the group has no data registration for its shape tree', async () => {
    await call(craig, 'access-authorizations.addForSingleResource', {
      resourceUri: eventUri,
      grantee: groupWebId,
      accessModes: ['acl:Read']
    });

    await waitForExpect(async () => {
      const container = await call(craig, 'access-grants.list', {
        filters: { 'http://www.w3.org/ns/solid/interop#hasDataInstance': eventUri },
        webId: craig.id
      });
      expect(arrayOf(container['ldp:contains'])).toHaveLength(1);
    });

    await new Promise(resolve => setTimeout(resolve, 3000));
    await expect(getCached(eventUri)).rejects.toThrow();
  });
});
