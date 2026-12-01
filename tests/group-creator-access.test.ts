import urlJoin from 'url-join';
import fetch from 'node-fetch';
import waitForExpect from 'wait-for-expect';
import { SignJWT, importJWK } from 'jose';
import { OBJECT_TYPES } from '@semapps/activitypub';
import { MIME_TYPES } from '@semapps/mime-types';
import { connectPodProvider, clearAllData, initializeAppServer } from './initialize.ts';
import ExampleAppService from './apps/example4.app.ts';
import { arrayOf } from './utils.ts';
import * as CONFIG from './config.ts';
jest.setTimeout(120000);

const INTEROP = 'http://www.w3.org/ns/solid/interop#';
const APP_URI = 'http://localhost:3001/app';
const EVENT_SHAPE_TREE = urlJoin(CONFIG.SHAPE_REPOSITORY_URL!, 'shapetrees/as/Event');
const AS_CONTEXT = { '@vocab': 'https://www.w3.org/ns/activitystreams#' };

describe('Rights of the members on the data they created in a group', () => {
  let podProvider: any,
    appServer: any,
    alice: any,
    bob: any,
    craig: any,
    groupWebId: string,
    containerUri: string,
    bobEventUri: string,
    craigEventUri: string;

  const call = (actor: any, actionName: string, params: any = {}) =>
    podProvider.call(actionName, params, { meta: { webId: actor.id, dataset: actor.preferredUsername } });

  const callOnGroup = (actor: any, actionName: string, params: any = {}) =>
    podProvider.call(actionName, params, { meta: { webId: actor.id, dataset: 'acme' } });

  const getRoleUri = (role: string) => podProvider.call('role-registrations.getUri', { groupWebId, role });

  const postEvent = (actor: any, name: string) =>
    callOnGroup(actor, 'ldp.container.post', {
      containerUri,
      resource: { '@context': AS_CONTEXT, '@type': OBJECT_TYPES.EVENT, name },
      contentType: MIME_TYPES.JSON
    });

  const updateEvent = (actor: any, eventUri: string, data: any) =>
    callOnGroup(actor, 'ldp.resource.put', {
      resource: { '@context': AS_CONTEXT, '@id': eventUri, '@type': OBJECT_TYPES.EVENT, ...data },
      contentType: MIME_TYPES.JSON
    });

  const getCreator = async (eventUri: string) => {
    const event = await podProvider.call(
      'ldp.resource.get',
      { resourceUri: eventUri, accept: MIME_TYPES.JSON, webId: 'system' },
      { meta: { dataset: 'acme' } }
    );
    return event['dc:creator'];
  };

  const getMemberGrants = async () => {
    const container = await podProvider.call('access-grants.list', {
      filters: { [`${INTEROP}derivedFromRoleRegistration`]: await getRoleUri('member') },
      webId: groupWebId
    });
    return arrayOf(container['ldp:contains']);
  };

  const getAppGrants = async (actor: any) => {
    const container = await call(actor, 'delegated-access-grants.list', {
      filters: {
        [`${INTEROP}grantee`]: APP_URI,
        [`${INTEROP}dataOwner`]: groupWebId,
        [`${INTEROP}hasDataRegistration`]: containerUri
      },
      webId: actor.id
    });
    return arrayOf(container['ldp:contains']);
  };

  const fetchWithApp = async (actor: any, url: string, init: any = {}) => {
    const { privateJwk } = await podProvider.call('jwk.get');
    const token = await new SignJWT({ webid: actor.id, azp: APP_URI })
      .setProtectedHeader({ alg: 'ES256' })
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(await importJWK(privateJwk, 'ES256'));
    return fetch(url, {
      ...init,
      headers: { Authorization: `Bearer ${token}`, Accept: MIME_TYPES.JSON, ...init.headers }
    });
  };

  const putWithApp = (actor: any, eventUri: string, name: string) =>
    fetchWithApp(actor, eventUri, {
      method: 'PUT',
      headers: { 'Content-Type': MIME_TYPES.JSON },
      body: JSON.stringify({ '@context': AS_CONTEXT, '@id': eventUri, '@type': OBJECT_TYPES.EVENT, name })
    });

  beforeAll(async () => {
    await clearAllData();

    podProvider = await connectPodProvider();

    appServer = await initializeAppServer(3001, 'appData', 'app_settings', 1, ExampleAppService);
    await appServer.start();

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

    await call(alice, 'registration-endpoint.register', {
      appUri: APP_URI,
      podOwner: groupWebId,
      acceptAllRequirements: true
    });

    containerUri = await podProvider.call('data-registrations.getByShapeTree', {
      shapeTreeUri: EVENT_SHAPE_TREE,
      podOwner: groupWebId
    });

    for (const member of [bob, craig]) {
      await podProvider.call('role-registrations.addMember', {
        roleRegistrationUri: await getRoleUri('member'),
        agentUri: member.id
      });
    }

    // The members may read and create events, and only update or delete the events they created
    await podProvider.call(
      'access-authorizations.addForShapeTree',
      {
        shapeTreeUri: EVENT_SHAPE_TREE,
        grantee: await getRoleUri('member'),
        accessModes: ['acl:Read', 'acl:Create'],
        creatorAccessModes: ['acl:Update', 'acl:Delete'],
        webId: groupWebId
      },
      { meta: { webId: groupWebId, dataset: 'acme' } }
    );
  }, 240000);

  afterAll(async () => {
    await appServer.stop();
    await podProvider.stop();
  });

  test('The grants of the members have the creator access modes', async () => {
    const grants = await getMemberGrants();
    expect(grants.map((grant: any) => grant['interop:grantee'])).toEqual(expect.arrayContaining([bob.id, craig.id]));
    for (const grant of grants) {
      expect(arrayOf(grant['interop:accessMode']).sort()).toEqual(['acl:Create', 'acl:Read']);
      expect(arrayOf(grant['interop:creatorAccessMode']).sort()).toEqual(['acl:Delete', 'acl:Update']);
    }
  });

  test('The members can create events and read the events of the others', async () => {
    bobEventUri = await postEvent(bob, 'Bob event');
    craigEventUri = await postEvent(craig, 'Craig event');

    await expect(getCreator(bobEventUri)).resolves.toBe(bob.id);
    await expect(getCreator(craigEventUri)).resolves.toBe(craig.id);

    await expect(
      callOnGroup(craig, 'ldp.resource.get', { resourceUri: bobEventUri, accept: MIME_TYPES.JSON })
    ).resolves.toMatchObject({ id: bobEventUri });
  });

  test('A member can update the events they created, not the others', async () => {
    await expect(updateEvent(bob, bobEventUri, { name: 'Bob event (updated)' })).resolves.toBeDefined();
    await expect(updateEvent(bob, craigEventUri, { name: 'Taken over by Bob' })).rejects.toMatchObject({
      code: 403
    });
  });

  test('The creator of an event cannot be changed by its update', async () => {
    await updateEvent(bob, bobEventUri, {
      name: 'Bob event',
      'http://purl.org/dc/terms/creator': { '@id': craig.id }
    });
    await expect(getCreator(bobEventUri)).resolves.toBe(bob.id);
    await expect(updateEvent(craig, bobEventUri, { name: 'Taken over by Craig' })).rejects.toMatchObject({
      code: 403
    });
  });

  test('A member can delete the events they created, not the others', async () => {
    await expect(callOnGroup(bob, 'ldp.resource.delete', { resourceUri: craigEventUri })).rejects.toMatchObject({
      code: 403
    });

    const eventUri = await postEvent(bob, 'Event to delete');
    await callOnGroup(bob, 'ldp.resource.delete', { resourceUri: eventUri });
    await waitForExpect(async () => {
      await expect(
        podProvider.call(
          'ldp.resource.get',
          { resourceUri: eventUri, accept: MIME_TYPES.JSON, webId: 'system' },
          { meta: { dataset: 'acme' } }
        )
      ).resolves.toMatchObject({ type: 'Tombstone' });
    });
  });

  test('An app used by a member gets the creator rights it requested', async () => {
    await call(bob, 'registration-endpoint.register', { appUri: APP_URI, storages: [groupWebId] });

    await waitForExpect(async () => {
      const grants = await getAppGrants(bob);
      expect(grants).toHaveLength(1);
      expect(arrayOf(grants[0]['interop:accessMode']).sort()).toEqual(['acl:Create', 'acl:Read']);
      expect(arrayOf(grants[0]['interop:creatorAccessMode']).sort()).toEqual(['acl:Delete', 'acl:Update']);
    });

    let res = await putWithApp(bob, bobEventUri, 'Updated through the app');
    expect(res.ok).toBeTruthy();

    res = await putWithApp(bob, craigEventUri, 'Taken over through the app');
    expect(res.status).toBe(403);

    res = await fetchWithApp(bob, containerUri, {
      method: 'POST',
      headers: { 'Content-Type': MIME_TYPES.JSON },
      body: JSON.stringify({ '@context': AS_CONTEXT, '@type': OBJECT_TYPES.EVENT, name: 'Created through the app' })
    });
    expect(res.status).toBe(201);
    await expect(getCreator(res.headers.get('Location')!)).resolves.toBe(bob.id);
  });

  test('A member removed from the role loses the creator rights', async () => {
    await podProvider.call('role-registrations.removeMember', {
      roleRegistrationUri: await getRoleUri('member'),
      agentUri: bob.id
    });

    await expect(updateEvent(bob, bobEventUri, { name: 'Still mine?' })).rejects.toMatchObject({ code: 403 });
    await expect(callOnGroup(bob, 'ldp.resource.delete', { resourceUri: bobEventUri })).rejects.toMatchObject({
      code: 403
    });
  });
});
