import urlJoin from 'url-join';
import waitForExpect from 'wait-for-expect';
import { ACTIVITY_TYPES } from '@semapps/activitypub';
import { arrayOf } from '@semapps/ldp';
import { MIME_TYPES } from '@semapps/mime-types';
import { connectPodProvider, clearAllData } from './initialize.ts';
import { fetchMails, hasPermissions } from './utils.ts';
jest.setTimeout(80000);
const NUM_PODS = 3;

describe('Test contacts features', () => {
  let actors: any = [],
    podProvider: any,
    alice: any,
    bob: any,
    craig: any,
    contactRequestToBob: any,
    contactRequestToCraig: any;

  beforeAll(async () => {
    clearAllData();

    podProvider = await connectPodProvider();

    for (let i = 1; i <= NUM_PODS; i++) {
      const actorData = require(`./data/actor${i}.json`);
      const { webId } = await podProvider.call('auth.signup', actorData);
      actors[i] = await podProvider.call(
        'activitypub.actor.awaitCreateComplete',
        {
          actorUri: webId,
          additionalKeys: ['url', 'apods:contacts', 'apods:contactRequests', 'apods:rejectedContacts']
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
    craig = actors[3];
  });

  afterAll(async () => {
    await podProvider.stop();
  });

  const canReadProfile = async (owner: any, reader: any) =>
    (await hasPermissions(podProvider, owner.url, { read: true }, reader.id)).read;

  const isInContactsRole = (owner: any, contact: any) =>
    podProvider.call('role-registrations.hasRole', {
      podWebId: owner.id,
      agentUri: contact.id,
      role: 'contacts',
      direct: true
    });

  test('Alice offers her contact to Bob and Craig', async () => {
    contactRequestToBob = await alice.call('activitypub.outbox.post', {
      collectionUri: alice.outbox,
      type: ACTIVITY_TYPES.OFFER,
      actor: alice.id,
      object: {
        type: ACTIVITY_TYPES.ADD,
        object: alice.url
      },
      content: 'Hey Bob, do you remember me ?',
      target: bob.id,
      to: bob.id
    });

    await waitForExpect(async () => {
      await expect(fetchMails()).resolves.toContainEqual(
        expect.objectContaining({
          recipients: ['<bob@test.com>'],
          subject: 'Alice would like to connect with you'
        })
      );
    }, 80_000);

    // Bob can see Alice's profile, even if he is not a contact yet
    await waitForExpect(async () => {
      await expect(canReadProfile(alice, bob)).resolves.toBeTruthy();
    });
    await expect(isInContactsRole(alice, bob)).resolves.toBeFalsy();

    await waitForExpect(async () => {
      await expect(
        bob.call('activitypub.collection.includes', {
          collectionUri: bob['apods:contactRequests'],
          itemUri: contactRequestToBob.id
        })
      ).resolves.toBeTruthy();
    });

    contactRequestToCraig = await alice.call('activitypub.outbox.post', {
      collectionUri: alice.outbox,
      type: ACTIVITY_TYPES.OFFER,
      actor: alice.id,
      object: {
        type: ACTIVITY_TYPES.ADD,
        object: alice.url
      },
      content: 'Hey Craig, long time no see !',
      target: craig.id,
      to: craig.id
    });

    await waitForExpect(async () => {
      await expect(
        bob.call('activitypub.collection.includes', {
          collectionUri: bob['apods:contactRequests'],
          itemUri: contactRequestToCraig.id
        })
      ).resolves.toBeFalsy();
    });

    await waitForExpect(async () => {
      await expect(fetchMails()).resolves.toContainEqual(
        expect.objectContaining({
          recipients: ['<craig@test.com>'],
          subject: 'Alice would like to connect with you'
        })
      );
    }, 80_000);
  });

  test('Bob accept Alice contact request', async () => {
    await bob.call('activitypub.outbox.post', {
      collectionUri: bob.outbox,
      type: ACTIVITY_TYPES.ACCEPT,
      actor: bob.id,
      object: contactRequestToBob.id,
      to: alice.id
    });

    await waitForExpect(async () => {
      await expect(
        bob.call('activitypub.collection.includes', {
          collectionUri: bob['apods:contactRequests'],
          itemUri: contactRequestToBob.id
        })
      ).resolves.toBeFalsy();
    });

    await waitForExpect(async () => {
      await expect(
        bob.call('activitypub.collection.includes', { collectionUri: bob['apods:contacts'], itemUri: alice.id })
      ).resolves.toBeTruthy();
    });

    await waitForExpect(async () => {
      await expect(
        alice.call('activitypub.collection.includes', { collectionUri: alice['apods:contacts'], itemUri: bob.id })
      ).resolves.toBeTruthy();
    });

    // Bob profile is cached in Alice dataset
    await waitForExpect(async () => {
      await expect(
        alice.call('triplestore.countTriplesOfSubject', {
          uri: alice.url,
          graphName: alice.url,
          dataset: bob.preferredUsername
        })
      ).resolves.toBeTruthy();
    });

    // Bob profile is attached to Alice /profiles container
    await waitForExpect(async () => {
      await expect(
        alice.call('ldp.container.includes', {
          containerUri: urlJoin(alice.id, 'data', 'vcard', 'individual'),
          resourceUri: bob.url,
          webId: alice.id
        })
      ).resolves.toBeTruthy();
    });

    // Alice profile is cached in Bob dataset
    await waitForExpect(async () => {
      await expect(
        bob.call('triplestore.countTriplesOfSubject', {
          uri: bob.url,
          graphName: bob.url,
          dataset: alice.preferredUsername
        })
      ).resolves.toBeTruthy();
    });

    // Alice profile is attached to Bob /profiles container
    await waitForExpect(async () => {
      await expect(
        bob.call('ldp.container.includes', {
          containerUri: urlJoin(bob.id, 'data', 'vcard', 'individual'),
          resourceUri: alice.url,
          webId: bob.id
        })
      ).resolves.toBeTruthy();
    });

    await waitForExpect(async () => {
      await expect(fetchMails()).resolves.toContainEqual(
        expect.objectContaining({
          recipients: ['<alice@test.com>'],
          subject: 'Bob is now part of your network'
        })
      );
    }, 80_000);

    // They are in the Contacts role of each other, which gives access to the profiles
    await waitForExpect(async () => {
      await expect(isInContactsRole(alice, bob)).resolves.toBeTruthy();
      await expect(isInContactsRole(bob, alice)).resolves.toBeTruthy();
    });
    await expect(canReadProfile(alice, bob)).resolves.toBeTruthy();
    await expect(canReadProfile(bob, alice)).resolves.toBeTruthy();

    // The profile is not shared individually anymore
    const authorizations = await alice.call('access-authorizations.listForSingleResource', {
      resourceUri: alice.url,
      webId: alice.id
    });
    expect(authorizations.map((a: any) => a['interop:grantee'])).not.toContain(bob.id);
  });

  test('The updates of Alice profile are sent to her contacts', async () => {
    const profile = await alice.call('ldp.resource.get', {
      resourceUri: alice.url,
      accept: MIME_TYPES.JSON,
      webId: alice.id
    });

    await alice.call('ldp.resource.put', {
      resource: { ...profile, 'vcard:given-name': 'Alicia' },
      contentType: MIME_TYPES.JSON,
      webId: alice.id
    });

    await waitForExpect(async () => {
      await expect(
        bob.call('ldp.remote.get', {
          resourceUri: alice.url,
          strategy: 'cacheOnly',
          accept: MIME_TYPES.JSON,
          webId: bob.id
        })
      ).resolves.toMatchObject({ 'vcard:given-name': 'Alicia' });
    });
  });

  test('Alice gives a role to her contacts only', async () => {
    const { id } = await alice.call('roles.create', { username: 'alice', label: 'Family' });
    await alice.call('roles.addMember', { username: 'alice', role: id, memberUri: bob.id });
    await expect(alice.call('roles.addMember', { username: 'alice', role: id, memberUri: craig.id })).rejects.toThrow();
    await expect(
      alice.call('roles.addMember', { username: 'alice', role: 'contacts', memberUri: craig.id })
    ).rejects.toThrow();

    await expect(alice.call('roles.list', { username: 'alice' })).resolves.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'contacts', members: [bob.id] }),
        expect.objectContaining({ id, label: 'Family', members: [bob.id] })
      ])
    );
    await expect(bob.call('roles.list', { username: 'alice' })).rejects.toThrow();
  });

  test('Craig reject Alice contact request', async () => {
    await craig.call('activitypub.outbox.post', {
      collectionUri: craig.outbox,
      type: ACTIVITY_TYPES.REJECT,
      actor: craig.id,
      object: contactRequestToCraig.id,
      to: alice.id
    });

    await waitForExpect(async () => {
      await expect(
        craig.call('activitypub.collection.includes', {
          collectionUri: craig['apods:contactRequests'],
          itemUri: contactRequestToCraig.id
        })
      ).resolves.toBeFalsy();
    });

    await waitForExpect(async () => {
      await expect(
        craig.call('activitypub.collection.includes', {
          collectionUri: craig['apods:rejectedContacts'],
          itemUri: alice.id
        })
      ).resolves.toBeTruthy();
    });

    await waitForExpect(async () => {
      await expect(canReadProfile(alice, craig)).resolves.toBeFalsy();
    });
  });

  test('Bob removes Alice from his contacts, and from all his roles', async () => {
    const { id } = await bob.call('roles.create', { username: 'bob', label: 'Friends' });
    await bob.call('roles.addMember', { username: 'bob', role: id, memberUri: alice.id });

    await bob.call('activitypub.outbox.post', {
      collectionUri: bob.outbox,
      type: ACTIVITY_TYPES.REMOVE,
      actor: bob.id,
      object: alice.id,
      origin: bob['apods:contacts']
    });

    await waitForExpect(async () => {
      await expect(
        bob.call('activitypub.collection.includes', {
          collectionUri: bob['apods:contacts'],
          itemUri: alice.id
        })
      ).resolves.toBeFalsy();
    });

    await waitForExpect(async () => {
      await expect(
        bob.call('ldp.container.includes', {
          containerUri: urlJoin(bob.id, 'data', 'vcard', 'individual'),
          resourceUri: alice.url,
          webId: alice.id
        })
      ).resolves.toBeFalsy();
    });

    await expect(isInContactsRole(bob, alice)).resolves.toBeFalsy();
    const roles = await bob.call('roles.list', { username: 'bob' });
    expect(roles.flatMap((role: any) => role.members)).not.toContain(alice.id);
    await waitForExpect(async () => {
      await expect(canReadProfile(bob, alice)).resolves.toBeFalsy();
    });
  });

  test('Alice automatically accepts the request of Bob, who is already in her contacts', async () => {
    const contactRequestToAlice = await bob.call('activitypub.outbox.post', {
      collectionUri: bob.outbox,
      type: ACTIVITY_TYPES.OFFER,
      actor: bob.id,
      object: {
        type: ACTIVITY_TYPES.ADD,
        object: bob.url
      },
      content: 'Hey Alice, sorry I removed you',
      target: alice.id,
      to: alice.id
    });

    await waitForExpect(async () => {
      await expect(
        bob.call('activitypub.collection.includes', { collectionUri: bob['apods:contacts'], itemUri: alice.id })
      ).resolves.toBeTruthy();
    });

    await waitForExpect(async () => {
      await expect(
        bob.call('ldp.container.includes', {
          containerUri: urlJoin(bob.id, 'data', 'vcard', 'individual'),
          resourceUri: alice.url,
          webId: bob.id
        })
      ).resolves.toBeTruthy();
    });

    await expect(
      alice.call('activitypub.collection.includes', {
        collectionUri: alice['apods:contactRequests'],
        itemUri: contactRequestToAlice.id
      })
    ).resolves.toBeFalsy();

    await waitForExpect(async () => {
      await expect(isInContactsRole(bob, alice)).resolves.toBeTruthy();
    });
    await expect(canReadProfile(bob, alice)).resolves.toBeTruthy();
  });

  test('Bob requests Alice to remove all his data from her Pod', async () => {
    const activity = await bob.call(
      'activitypub.outbox.post',
      {
        collectionUri: bob.outbox,
        type: ACTIVITY_TYPES.DELETE,
        actor: bob.id,
        object: bob.id,
        to: alice.id
      },
      { meta: { doNotProcessObject: true } }
    );

    await waitForExpect(async () => {
      await expect(
        alice.call('activitypub.collection.includes', {
          collectionUri: alice['apods:contacts'],
          itemUri: bob.id
        })
      ).resolves.toBeFalsy();
    });

    await waitForExpect(async () => {
      await expect(
        alice.call('ldp.container.includes', {
          containerUri: urlJoin(alice.id, 'data', 'vcard', 'individual'),
          resourceUri: bob.url
        })
      ).resolves.toBeFalsy();
    });

    await waitForExpect(async () => {
      await expect(isInContactsRole(alice, bob)).resolves.toBeFalsy();
    });

    await waitForExpect(async () => {
      const roles = await alice.call('roles.list', { username: 'alice' });
      expect(roles.flatMap((role: any) => role.members)).not.toContain(bob.id);
    });

    await waitForExpect(async () => {
      // TODO new action to only get most recent item in collection
      const outboxMenu = await bob.call('activitypub.collection.get', {
        resourceUri: bob.inbox
      });

      const outbox = await alice.call('activitypub.collection.get', {
        resourceUri: alice.outbox,
        afterEq: new URL(outboxMenu?.first).searchParams.get('afterEq')
      });

      await expect(arrayOf(outbox.orderedItems)[0]).toMatchObject({
        type: ACTIVITY_TYPES.ACCEPT,
        object: activity.id,
        actor: alice.id,
        to: bob.id
      });
    });
  });
});
