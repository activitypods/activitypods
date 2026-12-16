import http from 'http';
import urlJoin from 'url-join';
import waitForExpect from 'wait-for-expect';
import { MIME_TYPES } from '@semapps/mime-types';
import { connectPodProvider, clearAllData } from './initialize.ts';
import { generateDocuments } from '../app-framework/app-manifest/src/generate.ts';
import { arrayOf, hasPermissions } from './utils.ts';
import * as CONFIG from './config.ts';
jest.setTimeout(120000);

const APP_URL = 'http://localhost:3003/';
const APP_URI = urlJoin(APP_URL, 'app.json');
const EVENT_SHAPE_TREE = urlJoin(CONFIG.SHAPE_REPOSITORY_URL!, 'shapetrees/as/Event');
const PROFILE_SHAPE_TREE = urlJoin(CONFIG.SHAPE_REPOSITORY_URL!, 'shapetrees/as/Profile');

const manifestFor = (shareWith: string[]) => ({
  name: 'Members',
  description: 'The profiles of the members of a group',
  accessNeeds: {
    '@user': {
      required: ['apods:PostOutbox' as const],
      optional: [{ shapeTreeUri: PROFILE_SHAPE_TREE, accessMode: 'acl:Read', singleInstance: true, shareWith }]
    },
    org: {
      required: [
        { shapeTreeUri: EVENT_SHAPE_TREE, accessMode: ['acl:Read', 'acl:Write'] },
        // The app of the group may read the profiles shared with it
        { shapeTreeUri: PROFILE_SHAPE_TREE, accessMode: 'acl:Read' }
      ]
    }
  }
});

describe('Optional access needs granted on demand', () => {
  let podProvider: any, appServer: http.Server, alice: any, bob: any, craig: any, groupWebId: string;
  let manifest = manifestFor(['org']);
  let storages: Record<string, string> = {};

  const call = (actor: any, actionName: string, params: any = {}) =>
    podProvider.call(actionName, params, { meta: { webId: actor.id, dataset: actor.preferredUsername } });

  const getDocuments = () => generateDocuments(manifest, APP_URL, { storages }) as Record<string, any>;

  const getOptionalGroup = () => {
    const documents = getDocuments();
    return Object.values(documents).find(
      (doc: any) =>
        doc.type === 'interop:AccessNeedGroup' && doc['interop:accessNecessity'] === 'interop:AccessOptional'
    );
  };

  const getProfileNeedUri = () => arrayOf(getOptionalGroup()['interop:hasAccessNeed'])[0];

  const getBobAuthorizations = () =>
    call(bob, 'access-authorizations.listByGrantee', { grantee: APP_URI, webId: bob.id });

  // Without the optional need, only the needs on the data of the group are granted
  const expectOnlyGroupNeeds = (authorizations: any[]) => {
    expect(authorizations.map((a: any) => a['interop:registeredShapeTree']).sort()).toEqual(
      [EVENT_SHAPE_TREE, PROFILE_SHAPE_TREE].sort()
    );
    expect(authorizations.some((a: any) => a['interop:satisfiesAccessNeed'] === getProfileNeedUri())).toBe(false);
  };

  const getStatus = () => podProvider.call('app-status.get', { appUri: APP_URI }, { meta: { webId: bob.id } });

  beforeAll(async () => {
    await clearAllData();

    podProvider = await connectPodProvider();

    appServer = http.createServer((req, res) => {
      const document = getDocuments()[req.url!.slice(1)];
      if (!document) {
        res.writeHead(404).end();
      } else {
        res.writeHead(200, { 'Content-Type': MIME_TYPES.JSON }).end(JSON.stringify(document));
      }
    });
    await new Promise<void>(resolve => appServer.listen(3003, resolve));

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
    const group = await podProvider.call(
      'ldp.resource.get',
      { resourceUri: groupWebId, accept: MIME_TYPES.JSON, webId: 'system' },
      { meta: { dataset: 'acme' } }
    );
    storages = { org: group['pim:storage'] };

    await podProvider.call('role-registrations.addMember', {
      roleRegistrationUri: await podProvider.call('role-registrations.getUri', {
        podWebId: groupWebId,
        role: 'member'
      }),
      agentUri: bob.id
    });

    await call(alice, 'registration-endpoint.register', {
      appUri: APP_URI,
      podWebId: groupWebId,
      acceptAllRequirements: true
    });
  }, 120000);

  afterAll(async () => {
    await new Promise(resolve => appServer.close(resolve));
    await podProvider.stop();
  });

  test('The optional needs are not granted at registration', async () => {
    await call(bob, 'registration-endpoint.register', {
      appUri: APP_URI,
      acceptedAccessNeeds: [getProfileNeedUri()],
      acceptedSpecialRights: ['apods:PostOutbox']
    });

    expectOnlyGroupNeeds(await getBobAuthorizations());

    await expect(getStatus()).resolves.toMatchObject({ installed: true, upgradeNeeded: false });
  });

  test('A single resource of the user must be chosen', async () => {
    const accessNeedGroup = getOptionalGroup().id;

    await expect(call(bob, 'registration-endpoint.grant', { appUri: APP_URI, accessNeedGroup })).rejects.toThrow(
      /must be chosen/
    );

    await expect(
      call(bob, 'registration-endpoint.grant', {
        appUri: APP_URI,
        accessNeedGroup,
        selectedResources: { [getProfileNeedUri()]: alice.url }
      })
    ).rejects.toThrow(/not a resource of the user/);
  });

  test('The chosen profile is given to the app and shared with the group', async () => {
    await call(bob, 'registration-endpoint.grant', {
      appUri: APP_URI,
      accessNeedGroup: getOptionalGroup().id,
      selectedResources: { [getProfileNeedUri()]: bob.url }
    });

    const authorization = (await getBobAuthorizations()).find(
      (a: any) => a['interop:satisfiesAccessNeed'] === getProfileNeedUri()
    );
    expect(authorization).toMatchObject({
      'interop:scopeOfAuthorization': 'interop:SelectedFromRegistry',
      'interop:hasDataInstance': bob.url
    });

    // The group caches the profile, and its members may read it
    await waitForExpect(async () => {
      const container = await podProvider.call(
        'ldp.container.get',
        { containerUri: urlJoin(groupWebId, 'data/vcard/individual'), accept: MIME_TYPES.JSON, webId: alice.id },
        { meta: { dataset: 'acme' } }
      );
      expect(arrayOf(container['ldp:contains']).map((r: any) => r.id)).toContain(bob.url);
    });

    await waitForExpect(async () => {
      await expect(hasPermissions(podProvider, bob.url, { read: true }, alice.id)).resolves.toMatchObject({
        read: true
      });
    });
    await expect(hasPermissions(podProvider, bob.url, { read: true }, craig.id)).resolves.toMatchObject({
      read: false
    });
    await expect(hasPermissions(podProvider, bob.url, { read: true }, 'anon')).resolves.toMatchObject({
      read: false
    });
  });

  test('Choosing another profile removes the previous one from the group', async () => {
    const profilesUri = urlJoin(bob.id, 'data/vcard/individual');
    const otherProfileUri = await call(bob, 'ldp.container.post', {
      containerUri: profilesUri,
      resource: {
        '@context': 'https://www.w3.org/ns/activitystreams',
        type: ['vcard:Individual', 'Profile'],
        'vcard:given-name': 'Bob',
        describes: bob.id
      },
      contentType: MIME_TYPES.JSON,
      webId: bob.id
    });

    const getCachedProfiles = async () => {
      const container = await podProvider.call(
        'ldp.container.get',
        { containerUri: urlJoin(groupWebId, 'data/vcard/individual'), accept: MIME_TYPES.JSON, webId: alice.id },
        { meta: { dataset: 'acme' } }
      );
      return arrayOf(container['ldp:contains']).map((r: any) => r.id);
    };

    await call(bob, 'registration-endpoint.grant', {
      appUri: APP_URI,
      accessNeedGroup: getOptionalGroup().id,
      selectedResources: { [getProfileNeedUri()]: otherProfileUri }
    });

    await waitForExpect(async () => {
      const cached = await getCachedProfiles();
      expect(cached).toContain(otherProfileUri);
      expect(cached).not.toContain(bob.url);
    });
    await waitForExpect(async () => {
      await expect(hasPermissions(podProvider, otherProfileUri, { read: true }, alice.id)).resolves.toMatchObject({
        read: true
      });
    });
    // Sharing a profile with the group doesn't reveal the main profile of its creator
    await expect(hasPermissions(podProvider, bob.url, { read: true }, alice.id)).resolves.toMatchObject({
      read: false
    });

    // Back to the first profile
    await call(bob, 'registration-endpoint.grant', {
      appUri: APP_URI,
      accessNeedGroup: getOptionalGroup().id,
      selectedResources: { [getProfileNeedUri()]: bob.url }
    });

    await waitForExpect(async () => {
      const cached = await getCachedProfiles();
      expect(cached).toContain(bob.url);
      expect(cached).not.toContain(otherProfileUri);
    });
    await waitForExpect(async () => {
      await expect(hasPermissions(podProvider, otherProfileUri, { read: true }, alice.id)).resolves.toMatchObject({
        read: false
      });
    });
  });

  test('A single profile is shared with the group, whether on the join screen or by the app', async () => {
    const joinProfileUri = await call(bob, 'ldp.container.post', {
      containerUri: urlJoin(bob.id, 'data/vcard/individual'),
      resource: {
        '@context': 'https://www.w3.org/ns/activitystreams',
        type: ['vcard:Individual', 'Profile'],
        'vcard:given-name': 'Bob',
        describes: bob.id
      },
      contentType: MIME_TYPES.JSON,
      webId: bob.id
    });
    const isSharedWithGroup = async (resourceUri: string) => {
      const { authorizations } = await call(bob, 'authorization-endpoint.getAuthorizations', { resource: resourceUri });
      return authorizations.some((authorization: any) => authorization.grantee === groupWebId);
    };
    await expect(isSharedWithGroup(bob.url)).resolves.toBe(true);

    // As the join screen of the authorization agent does
    await call(bob, 'authorization-endpoint.updateAuthorizations', {
      resourceUri: joinProfileUri,
      authorizations: [{ grantee: groupWebId, accessModes: ['acl:Read'] }]
    });
    await expect(isSharedWithGroup(joinProfileUri)).resolves.toBe(true);
    await expect(isSharedWithGroup(bob.url)).resolves.toBe(false);

    await call(bob, 'registration-endpoint.grant', {
      appUri: APP_URI,
      accessNeedGroup: getOptionalGroup().id,
      selectedResources: { [getProfileNeedUri()]: bob.url }
    });
    await expect(isSharedWithGroup(bob.url)).resolves.toBe(true);
    await expect(isSharedWithGroup(joinProfileUri)).resolves.toBe(false);
  });

  test('The profile is as public as the profiles of the group', async () => {
    await call(alice, 'authorization-endpoint.updateAuthorizations', {
      shapeTreeUri: PROFILE_SHAPE_TREE,
      podWebId: groupWebId,
      authorizations: [{ grantee: 'http://xmlns.com/foaf/0.1/Agent', accessModes: ['acl:Read'] }]
    });

    await call(bob, 'registration-endpoint.grant', {
      appUri: APP_URI,
      accessNeedGroup: getOptionalGroup().id,
      selectedResources: { [getProfileNeedUri()]: bob.url }
    });

    await waitForExpect(async () => {
      await expect(hasPermissions(podProvider, bob.url, { read: true }, 'anon')).resolves.toMatchObject({
        read: true
      });
    });
  });

  test('Changing an optional need which was granted requires an upgrade', async () => {
    const oldNeedUri = getProfileNeedUri();
    manifest = manifestFor(['public', 'org']);
    expect(getProfileNeedUri()).not.toEqual(oldNeedUri);

    await expect(getStatus()).resolves.toMatchObject({ upgradeNeeded: true });

    await call(bob, 'registration-endpoint.upgrade', { appUri: APP_URI, acceptAllRequirements: true });

    // The profile must be chosen again
    await waitForExpect(async () => {
      expectOnlyGroupNeeds(await getBobAuthorizations());
    });

    await call(bob, 'registration-endpoint.grant', {
      appUri: APP_URI,
      accessNeedGroup: getOptionalGroup().id,
      selectedResources: { [getProfileNeedUri()]: bob.url }
    });

    await waitForExpect(async () => {
      await expect(hasPermissions(podProvider, bob.url, { read: true }, 'anon')).resolves.toMatchObject({
        read: true
      });
    });
  });

  test('Adding an optional need does not require an upgrade', async () => {
    manifest = {
      ...manifest,
      accessNeeds: {
        ...manifest.accessNeeds,
        '@user': {
          ...manifest.accessNeeds['@user'],
          optional: [
            ...manifest.accessNeeds['@user'].optional,
            { shapeTreeUri: EVENT_SHAPE_TREE, accessMode: 'acl:Read' } as any
          ]
        }
      }
    };

    await expect(getStatus()).resolves.toMatchObject({ upgradeNeeded: false });
  });
});
