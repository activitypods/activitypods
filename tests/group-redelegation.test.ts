import urlJoin from 'url-join';
import waitForExpect from 'wait-for-expect';
import { OBJECT_TYPES } from '@semapps/activitypub';
import { MIME_TYPES } from '@semapps/mime-types';
import { connectPodProvider, clearAllData } from './initialize.ts';
import { arrayOf, hasPermissions } from './utils.ts';
import * as CONFIG from './config.ts';
jest.setTimeout(100000);

const INTEROP = 'http://www.w3.org/ns/solid/interop#';
const EVENT_SHAPE_TREE = urlJoin(CONFIG.SHAPE_REPOSITORY_URL!, 'shapetrees/as/Event');

describe('Test private data of members shared with a group', () => {
  let podProvider: any,
    alice: any,
    bob: any,
    craig: any,
    daisy: any,
    groupWebId: string,
    memberRoleUri: string,
    eventUri: string,
    privateEventUri: string,
    picnicUri: string;

  const call = (actor: any, actionName: string, params: any) =>
    podProvider.call(actionName, params, { meta: { webId: actor.id, dataset: actor.preferredUsername } });

  const hasRights = async (actor: any, resourceUri: string, rights: any) =>
    hasPermissions(podProvider, resourceUri, rights, actor.id);

  const setRoleAccess = (accessModes: string[]) =>
    podProvider.call(
      accessModes.length > 0 ? 'access-authorizations.addForShapeTree' : 'access-authorizations.removeForShapeTree',
      { shapeTreeUri: EVENT_SHAPE_TREE, grantee: memberRoleUri, accessModes, webId: groupWebId },
      { meta: { webId: groupWebId, dataset: 'acme' } }
    );

  const getReceivedGrants = async () => {
    const container = await podProvider.call(
      'access-grants.list',
      { filters: { [`${INTEROP}dataOwner`]: craig.id }, webId: groupWebId },
      { meta: { dataset: 'acme' } }
    );
    return arrayOf(container['ldp:contains']);
  };

  // The delegated grants given through the member role (Alice also gets some as an admin)
  const getDelegatedGrants = async () => {
    const container = await call(craig, 'delegated-access-grants.list', {
      filters: {
        [`${INTEROP}grantedBy`]: groupWebId,
        [`${INTEROP}derivedFromRoleRegistration`]: memberRoleUri
      },
      webId: craig.id
    });
    return arrayOf(container['ldp:contains']);
  };

  const getGrantees = async () => (await getDelegatedGrants()).map((grant: any) => grant['interop:grantee']).sort();

  const getGrantsByInstances = async () =>
    Object.fromEntries(
      (await getDelegatedGrants()).map((grant: any) => [
        grant['interop:grantee'],
        {
          instances: arrayOf(grant['interop:hasDataInstance']).sort(),
          modes: arrayOf(grant['interop:accessMode']).sort()
        }
      ])
    );

  const createEvent = async (name: string) => {
    const containerUri = await call(craig, 'data-registrations.generateFromShapeTree', {
      shapeTreeUri: EVENT_SHAPE_TREE,
      podWebId: craig.id
    });
    return call(craig, 'ldp.container.post', {
      containerUri,
      resource: { type: OBJECT_TYPES.EVENT, name },
      contentType: MIME_TYPES.JSON,
      webId: craig.id
    });
  };

  beforeAll(async () => {
    await clearAllData();

    podProvider = await connectPodProvider();

    const actors = [];
    for (let i = 1; i <= 4; i++) {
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
    [alice, bob, craig, daisy] = actors;

    await call(alice, 'groups.create', { id: 'acme', type: 'foaf:Organization' });
    groupWebId = urlJoin(new URL(alice.id).origin, 'acme');

    memberRoleUri = await podProvider.call('role-registrations.getUri', { podWebId: groupWebId, role: 'member' });
    for (const actor of [bob, craig]) {
      await podProvider.call('role-registrations.addMember', {
        roleRegistrationUri: memberRoleUri,
        agentUri: actor.id
      });
    }

    eventUri = await createEvent('General assembly');
    privateEventUri = await createEvent('Birthday party');
    picnicUri = await createEvent('Picnic');

    await setRoleAccess(['acl:Read']);
  }, 100000);

  afterAll(async () => {
    await podProvider.stop();
  });

  test('Data shared with the group with the right to delegate it is shared with the roles who can read this type of data', async () => {
    await call(craig, 'access-authorizations.addForSingleResource', {
      resourceUri: eventUri,
      grantee: groupWebId,
      accessModes: ['acl:Read'],
      delegationAllowed: true,
      delegationLimit: 1
    });

    // One delegated grant per member, except the data owner
    await waitForExpect(async () => {
      const delegatedGrants = await getDelegatedGrants();
      expect(delegatedGrants.map((grant: any) => grant['interop:grantee']).sort()).toEqual([alice.id, bob.id].sort());
      for (const grant of delegatedGrants) {
        expect(grant).toMatchObject({
          'interop:derivedFromRoleRegistration': memberRoleUri,
          'interop:hasDataInstance': eventUri
        });
        expect(grant['interop:delegationAllowed']).toBeUndefined();
      }
    });

    await waitForExpect(async () => {
      for (const actor of [alice, bob]) {
        await expect(hasRights(actor, eventUri, { read: true, write: true })).resolves.toMatchObject({
          read: true,
          write: false
        });
      }
    });
  });

  test('Data shared with the group without the right to delegate it is not shared with its members', async () => {
    await call(craig, 'access-authorizations.addForSingleResource', {
      resourceUri: privateEventUri,
      grantee: groupWebId,
      accessModes: ['acl:Read']
    });

    await waitForExpect(async () => {
      await expect(hasRights({ id: groupWebId }, privateEventUri, { read: true })).resolves.toMatchObject({
        read: true
      });
    });

    await expect(getGrantees()).resolves.toEqual([alice.id, bob.id].sort());
    for (const actor of [alice, bob]) {
      await expect(hasRights(actor, privateEventUri, { read: true })).resolves.toMatchObject({ read: false });
    }
  });

  test('A new member of the role gets access to the data shared with the group', async () => {
    await podProvider.call('role-registrations.addMember', {
      roleRegistrationUri: memberRoleUri,
      agentUri: daisy.id
    });

    await waitForExpect(async () => {
      await expect(getGrantees()).resolves.toEqual([alice.id, bob.id, daisy.id].sort());
    });

    await waitForExpect(async () => {
      await expect(hasRights(daisy, eventUri, { read: true })).resolves.toMatchObject({ read: true });
    });

    await expect(hasRights(daisy, privateEventUri, { read: true })).resolves.toMatchObject({ read: false });
  });

  test('A member removed from the role loses access to the data shared with the group', async () => {
    await podProvider.call('role-registrations.removeMember', {
      roleRegistrationUri: memberRoleUri,
      agentUri: bob.id
    });

    await waitForExpect(async () => {
      await expect(getGrantees()).resolves.toEqual([alice.id, daisy.id].sort());
    });

    await waitForExpect(async () => {
      await expect(hasRights(bob, eventUri, { read: true })).resolves.toMatchObject({ read: false });
    });

    for (const actor of [alice, daisy]) {
      await expect(hasRights(actor, eventUri, { read: true })).resolves.toMatchObject({ read: true });
    }
  });

  test('If the member shares another resource with the same rights, the grants of the members are replaced', async () => {
    await call(craig, 'access-authorizations.addForSingleResource', {
      resourceUri: picnicUri,
      grantee: groupWebId,
      accessModes: ['acl:Read'],
      delegationAllowed: true,
      delegationLimit: 1
    });

    await waitForExpect(async () => {
      const expected = { instances: [eventUri, picnicUri].sort(), modes: ['acl:Read'] };
      await expect(getGrantsByInstances()).resolves.toEqual({ [alice.id]: expected, [daisy.id]: expected });
    });

    await waitForExpect(async () => {
      for (const actor of [alice, daisy]) {
        await expect(hasRights(actor, picnicUri, { read: true })).resolves.toMatchObject({ read: true });
        await expect(hasRights(actor, eventUri, { read: true })).resolves.toMatchObject({ read: true });
      }
    });
  });

  test('If the member gives more rights on a resource, the members only get the rights of their role', async () => {
    await call(craig, 'access-authorizations.addForSingleResource', {
      resourceUri: eventUri,
      grantee: groupWebId,
      accessModes: ['acl:Read', 'acl:Write'],
      delegationAllowed: true,
      delegationLimit: 1
    });

    await waitForExpect(async () => {
      const grants = await getReceivedGrants();
      expect(
        grants.map((g: any) => [arrayOf(g['interop:hasDataInstance']), arrayOf(g['interop:accessMode']).sort()])
      ).toEqual(
        expect.arrayContaining([
          [[picnicUri], ['acl:Read']],
          [[eventUri], ['acl:Delete', 'acl:Read', 'acl:Update']]
        ])
      );
    });

    await waitForExpect(async () => {
      const delegatedGrants = await getDelegatedGrants();
      expect(delegatedGrants).toHaveLength(4);
      for (const grant of delegatedGrants) expect(arrayOf(grant['interop:accessMode'])).toEqual(['acl:Read']);
    });

    // The admins can modify all the data of the group
    await waitForExpect(async () => {
      await expect(hasRights(alice, eventUri, { write: true })).resolves.toMatchObject({ write: true });
    });
    await expect(hasRights(daisy, eventUri, { read: true, write: true })).resolves.toMatchObject({
      read: true,
      write: false
    });
  });

  test('If the role is allowed to modify the events, the grants of the members are changed', async () => {
    await setRoleAccess(['acl:Read', 'acl:Write']);

    await waitForExpect(async () => {
      for (const actor of [alice, daisy]) {
        await expect(hasRights(actor, eventUri, { read: true, write: true })).resolves.toMatchObject({
          read: true,
          write: true
        });
        await expect(hasRights(actor, picnicUri, { read: true, write: true })).resolves.toMatchObject({
          read: true,
          write: false
        });
      }
    });

    await waitForExpect(async () => {
      await expect(getDelegatedGrants()).resolves.toHaveLength(4);
    });
  });

  test('If the member stops sharing a resource, the members lose access to it', async () => {
    await call(craig, 'access-authorizations.removeForSingleResource', {
      resourceUri: eventUri,
      grantee: groupWebId
    });

    await waitForExpect(async () => {
      const expected = { instances: [picnicUri], modes: ['acl:Read'] };
      await expect(getGrantsByInstances()).resolves.toEqual({ [alice.id]: expected, [daisy.id]: expected });
    });

    await waitForExpect(async () => {
      for (const actor of [alice, daisy]) {
        await expect(hasRights(actor, eventUri, { read: true })).resolves.toMatchObject({ read: false });
        await expect(hasRights(actor, picnicUri, { read: true })).resolves.toMatchObject({ read: true });
      }
    });
  });

  test('If the member shares all its events with the group, the members can read them, including new ones', async () => {
    await call(craig, 'access-authorizations.addForShapeTree', {
      shapeTreeUri: EVENT_SHAPE_TREE,
      grantee: groupWebId,
      accessModes: ['acl:Read'],
      delegationAllowed: true,
      delegationLimit: 1,
      webId: craig.id
    });

    await waitForExpect(async () => {
      const grants = (await getDelegatedGrants()).filter(
        (grant: any) => grant['interop:scopeOfGrant'] === 'interop:AllFromRegistry'
      );
      expect(grants.map((grant: any) => grant['interop:grantee']).sort()).toEqual([alice.id, daisy.id].sort());
    });

    const concertUri = await createEvent('Concert');

    await waitForExpect(async () => {
      for (const actor of [alice, daisy]) {
        await expect(hasRights(actor, privateEventUri, { read: true })).resolves.toMatchObject({ read: true });
        await expect(hasRights(actor, concertUri, { read: true })).resolves.toMatchObject({ read: true });
      }
    });
  });

  test('If the member stops sharing all its events, the members only keep the resources shared one by one', async () => {
    await call(craig, 'access-authorizations.removeForShapeTree', {
      shapeTreeUri: EVENT_SHAPE_TREE,
      grantee: groupWebId,
      webId: craig.id
    });

    await waitForExpect(async () => {
      for (const actor of [alice, daisy]) {
        await expect(hasRights(actor, privateEventUri, { read: true })).resolves.toMatchObject({ read: false });
        await expect(hasRights(actor, picnicUri, { read: true })).resolves.toMatchObject({ read: true });
      }
    });
  });

  test('If the role loses its access to the events, its members lose access to the data shared with the group', async () => {
    await setRoleAccess([]);

    await waitForExpect(async () => {
      await expect(getDelegatedGrants()).resolves.toHaveLength(0);
    });

    await waitForExpect(async () => {
      await expect(hasRights(daisy, picnicUri, { read: true })).resolves.toMatchObject({ read: false });
    });
    // Still readable by the admins
    await expect(hasRights(alice, picnicUri, { read: true })).resolves.toMatchObject({ read: true });
  });
});
