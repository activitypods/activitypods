import urlJoin from 'url-join';
import waitForExpect from 'wait-for-expect';
import { OBJECT_TYPES } from '@semapps/activitypub';
import { arrayOf } from '@semapps/ldp';
import { MIME_TYPES } from '@semapps/mime-types';

import { connectPodProvider, clearAllData, createActor, initializeAppServer, installApp } from './initialize.ts';

import ExampleAppService from './apps/example3.app.ts';
import { hasPermissions } from './utils.ts';
import * as CONFIG from './config.ts';
jest.setTimeout(120000);
const APP_SERVER_BASE_URL = 'http://localhost:3001';
const APP_URI = urlJoin(APP_SERVER_BASE_URL, 'app');

describe('Test resource sharing features', () => {
  let podProvider: any,
    appServer: any,
    alice: any,
    bob: any,
    craig: any,
    eventContainerUri: any,
    eventUri: any,
    event2Uri: any,
    event3Uri: any,
    bobAppRegistration,
    bobAppRegistrationUri: any,
    aliceRegistrationForBob: any;

  beforeAll(async () => {
    clearAllData();

    podProvider = await connectPodProvider();

    appServer = await initializeAppServer(3001, 'appData', 'app_settings', 1, ExampleAppService);
    await appServer.start();

    alice = await createActor(podProvider, 'alice');
    bob = await createActor(podProvider, 'bob');
    craig = await createActor(podProvider, 'craig');

    bobAppRegistrationUri = await installApp(bob, APP_URI);
  });

  const findInBobInbox = async (type: string, objectUri: string) => {
    const inboxMenu = await bob.call('activitypub.collection.get', { resourceUri: bob.inbox });
    const inbox = await bob.call('activitypub.collection.get', {
      resourceUri: bob.inbox,
      afterEq: new URL(inboxMenu.first).searchParams.get('afterEq')
    });
    return arrayOf(inbox.orderedItems).find(
      (activity: any) => activity.type === type && (activity.object?.id || activity.object) === objectUri
    );
  };

  afterAll(async () => {
    await podProvider.stop();
    await appServer.stop();
  });

  test('Alice creates an event', async () => {
    // Create container manually so that we don't need to install the app
    eventContainerUri = await alice.call('data-registrations.generateFromShapeTree', {
      shapeTreeUri: urlJoin(CONFIG.SHAPE_REPOSITORY_URL, 'shapetrees/as/Event'),
      podWebId: alice.id
    });

    eventUri = await alice.call('ldp.container.post', {
      containerUri: eventContainerUri,
      resource: {
        type: OBJECT_TYPES.EVENT,
        name: 'Birthday party !!'
      },
      contentType: MIME_TYPES.JSON
    });
  });

  test('Alice share her event with Bob and social agent registrations are created', async () => {
    await alice.call('access-authorizations.addForSingleResource', {
      resourceUri: eventUri,
      grantee: bob.id,
      accessModes: ['acl:Read']
    });

    // Alice created a social agent registration for Bob
    await waitForExpect(async () => {
      aliceRegistrationForBob = await alice.call('social-agent-registrations.getForAgent', {
        agentUri: bob.id,
        podWebId: alice.id
      });
      expect(aliceRegistrationForBob).toMatchObject({
        'interop:registeredAgent': bob.id,
        'interop:registeredBy': alice.id
      });
    });

    // Bob created a reciprocal registration for Alice
    await waitForExpect(async () => {
      const bobRegistrationForAlice = await bob.call('social-agent-registrations.getForAgent', {
        agentUri: alice.id,
        podWebId: bob.id
      });
      expect(bobRegistrationForAlice).toMatchObject({
        'interop:registeredAgent': alice.id,
        'interop:registeredBy': bob.id
      });
    });
  });

  test('An authorization is created in Alice storage', async () => {
    await waitForExpect(async () => {
      const authorizations = await alice.call('access-authorizations.listForSingleResource', {
        resourceUri: eventUri
      });

      expect(authorizations).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            type: 'interop:AccessAuthorization',
            'interop:dataOwner': alice.id,
            'interop:grantee': bob.id,
            'interop:granteeType': 'interop:SocialAgent',
            'interop:hasDataInstance': eventUri,
            'interop:registeredShapeTree': urlJoin(CONFIG.SHAPE_REPOSITORY_URL, 'shapetrees/as/Event'),
            'interop:scopeOfAuthorization': 'interop:SelectedFromRegistry'
          })
        ])
      );
    });
  });

  test('A grant for the event is declared in Bob registration', async () => {
    const grant = await alice.call('access-grants.get', {
      resourceUri: aliceRegistrationForBob['interop:hasAccessGrant']
    });

    expect(grant).toMatchObject({
      type: 'interop:AccessGrant',
      'interop:dataOwner': alice.id,
      'interop:grantee': bob.id,
      'interop:granteeType': 'interop:SocialAgent',
      'interop:hasDataInstance': eventUri,
      'interop:registeredShapeTree': urlJoin(CONFIG.SHAPE_REPOSITORY_URL, 'shapetrees/as/Event'),
      'interop:scopeOfGrant': 'interop:SelectedFromRegistry'
    });

    // Bob can fetch Alice event
    await expect(
      bob.call('ldp.resource.get', {
        resourceUri: eventUri,
        accept: MIME_TYPES.JSON
      })
    ).resolves.not.toThrow();
  });

  test('Bob receives an Update activity when Alice modifies the shared event', async () => {
    const event = await alice.call('ldp.resource.get', { resourceUri: eventUri, accept: MIME_TYPES.JSON });

    await alice.call('ldp.resource.put', {
      resource: { ...event, name: 'Birthday party !!!' },
      contentType: MIME_TYPES.JSON
    });

    await waitForExpect(async () => {
      await expect(findInBobInbox('Update', eventUri)).resolves.toMatchObject({ actor: alice.id });
    });
  });

  test('A delegated grant is created by Bob AA for the application', async () => {
    await waitForExpect(async () => {
      bobAppRegistration = await bob.call('app-registrations.get', {
        resourceUri: bobAppRegistrationUri
      });

      const grants = await bob.call('app-registrations.getGrants', {
        agentRegistration: bobAppRegistration,
        podWebId: bob.id
      });

      expect(grants).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            type: 'interop:DelegatedAccessGrant',
            'interop:accessMode': 'acl:Read',
            'interop:dataOwner': alice.id,
            'interop:grantee': APP_URI,
            'interop:granteeType': 'interop:Application',
            'interop:grantedBy': bob.id,
            'interop:hasDataInstance': eventUri,
            'interop:hasDataRegistration': eventContainerUri,
            'interop:registeredShapeTree': urlJoin(CONFIG.SHAPE_REPOSITORY_URL, 'shapetrees/as/Event'),
            'interop:scopeOfGrant': 'interop:SelectedFromRegistry'
          })
        ])
      );
    });
  });

  test('Craig installs the app after Alice shared her event and a delegated grant is created', async () => {
    await alice.call('access-authorizations.addForSingleResource', {
      resourceUri: eventUri,
      grantee: craig.id,
      accessModes: ['acl:Read']
    });

    const craigAppRegistrationUri = await installApp(craig, APP_URI);

    await waitForExpect(async () => {
      const craigAppRegistration = await craig.call('app-registrations.get', {
        resourceUri: craigAppRegistrationUri
      });

      const grants = await craig.call('app-registrations.getGrants', {
        agentRegistration: craigAppRegistration,
        podWebId: craig.id
      });

      expect(grants).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            type: 'interop:DelegatedAccessGrant',
            'interop:accessMode': 'acl:Read',
            'interop:dataOwner': alice.id,
            'interop:grantee': APP_URI,
            'interop:granteeType': 'interop:Application',
            'interop:grantedBy': craig.id,
            'interop:hasDataInstance': eventUri,
            'interop:hasDataRegistration': eventContainerUri,
            'interop:registeredShapeTree': urlJoin(CONFIG.SHAPE_REPOSITORY_URL, 'shapetrees/as/Event'),
            'interop:scopeOfGrant': 'interop:SelectedFromRegistry'
          })
        ])
      );
    });

    // Craig can fetch Alice event
    await expect(
      craig.call('ldp.resource.get', {
        resourceUri: eventUri,
        accept: MIME_TYPES.JSON
      })
    ).resolves.not.toThrow();
  });

  test('Alice shares another event with Bob', async () => {
    event2Uri = await alice.call('ldp.container.post', {
      containerUri: eventContainerUri,
      resource: {
        type: OBJECT_TYPES.EVENT,
        name: 'Barbecue in my garden'
      },
      contentType: MIME_TYPES.JSON
    });

    await alice.call('access-authorizations.addForSingleResource', {
      resourceUri: event2Uri,
      grantee: bob.id,
      accessModes: ['acl:Read']
    });

    // Alice authorization is regenerated
    await waitForExpect(async () => {
      const authorizations = await alice.call('access-authorizations.listForSingleResource', {
        resourceUri: eventUri
      });

      expect(authorizations).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            type: 'interop:AccessAuthorization',
            'interop:dataOwner': alice.id,
            'interop:grantee': bob.id,
            'interop:granteeType': 'interop:SocialAgent',
            'interop:hasDataInstance': expect.arrayContaining([eventUri, event2Uri]),
            'interop:registeredShapeTree': urlJoin(CONFIG.SHAPE_REPOSITORY_URL, 'shapetrees/as/Event'),
            'interop:scopeOfAuthorization': 'interop:SelectedFromRegistry',
            'interop:replaces': expect.anything()
          })
        ])
      );
    });

    // Alice registration for Bob is updated
    await waitForExpect(async () => {
      const updatedRegistration = await alice.call('social-agent-registrations.getForAgent', {
        agentUri: bob.id,
        podWebId: alice.id
      });

      await expect(
        alice.call('social-agent-registrations.getGrants', {
          agentRegistration: updatedRegistration,
          podWebId: alice.id
        })
      ).resolves.toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            type: 'interop:AccessGrant',
            'interop:dataOwner': alice.id,
            'interop:grantee': bob.id,
            'interop:granteeType': 'interop:SocialAgent',
            'interop:hasDataInstance': expect.arrayContaining([eventUri, event2Uri]),
            'interop:registeredShapeTree': urlJoin(CONFIG.SHAPE_REPOSITORY_URL, 'shapetrees/as/Event'),
            'interop:scopeOfGrant': 'interop:SelectedFromRegistry',
            'interop:replaces': expect.anything()
          })
        ])
      );
    });

    // Bob registration for Example App is updated
    await waitForExpect(async () => {
      const updatedRegistration = await bob.call('app-registrations.getForAgent', {
        agentUri: APP_URI,
        podWebId: bob.id
      });

      await expect(
        bob.call('app-registrations.getGrants', {
          agentRegistration: updatedRegistration,
          podWebId: bob.id
        })
      ).resolves.toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            type: 'interop:DelegatedAccessGrant',
            'interop:accessMode': 'acl:Read',
            'interop:dataOwner': alice.id,
            'interop:grantee': APP_URI,
            'interop:granteeType': 'interop:Application',
            'interop:grantedBy': bob.id,
            'interop:hasDataInstance': expect.arrayContaining([eventUri, event2Uri]),
            'interop:hasDataRegistration': eventContainerUri,
            'interop:registeredShapeTree': urlJoin(CONFIG.SHAPE_REPOSITORY_URL, 'shapetrees/as/Event'),
            'interop:scopeOfGrant': 'interop:SelectedFromRegistry'
          })
        ])
      );
    });

    // Bob can fetch Alice new event
    await expect(
      bob.call('ldp.resource.get', {
        resourceUri: event2Uri,
        accept: MIME_TYPES.JSON
      })
    ).resolves.not.toThrow();
  });

  test('Alice un-share her event with Craig', async () => {
    await alice.call('access-authorizations.removeForSingleResource', {
      resourceUri: eventUri,
      grantee: craig.id
    });

    // Alice registration for Craig doesn't contain any access grant
    await waitForExpect(async () => {
      const craigRegistration = await alice.call('social-agent-registrations.getForAgent', {
        agentUri: craig.id,
        podWebId: alice.id
      });
      expect(craigRegistration['interop:hasAccessGrant']).toBeUndefined();
    });

    // Delegated grants has been removed from app registration
    await waitForExpect(async () => {
      const updatedRegistration = await craig.call('app-registrations.getForAgent', {
        agentUri: APP_URI,
        podWebId: craig.id
      });

      expect(arrayOf(updatedRegistration['interop:hasAccessGrant'])).toHaveLength(1);
    });

    // Craig cannot fetch Alice event anymore
    await waitForExpect(async () => {
      await expect(
        craig.call('ldp.resource.get', {
          resourceUri: eventUri,
          accept: MIME_TYPES.JSON
        })
      ).rejects.toThrow();
    });
  });

  test('Alice shares two other events with other rights, and un-share the second event, without mixing grants', async () => {
    const createEvent = (name: string) =>
      alice.call('ldp.container.post', {
        containerUri: eventContainerUri,
        resource: { type: OBJECT_TYPES.EVENT, name },
        contentType: MIME_TYPES.JSON
      });
    event3Uri = await createEvent('Hackathon');
    const event4Uri = await createEvent('Concert');

    // The authorization for the third event is replaced while an older grant exists for Bob
    for (const resourceUri of [event3Uri, event4Uri]) {
      await alice.call('access-authorizations.addForSingleResource', {
        resourceUri,
        grantee: bob.id,
        accessModes: ['acl:Read', 'acl:Write']
      });
    }

    await alice.call('access-authorizations.removeForSingleResource', {
      resourceUri: event2Uri,
      grantee: bob.id
    });

    const getGrantsInstances = async () => {
      const registration = await alice.call('social-agent-registrations.getForAgent', {
        agentUri: bob.id,
        podWebId: alice.id
      });
      const grants = await alice.call('social-agent-registrations.getGrants', {
        agentRegistration: registration,
        podWebId: alice.id
      });
      return grants.map((grant: any) => arrayOf(grant['interop:hasDataInstance']).sort()).sort();
    };

    await waitForExpect(async () => {
      await expect(getGrantsInstances()).resolves.toEqual([[eventUri], [event3Uri, event4Uri].sort()].sort());
    });

    const hasRights = (resourceUri: string) =>
      hasPermissions(podProvider, resourceUri, { read: true, write: true }, bob.id);

    await waitForExpect(async () => {
      await expect(hasRights(eventUri)).resolves.toMatchObject({ read: true, write: false });
      await expect(hasRights(event2Uri)).resolves.toMatchObject({ read: false, write: false });
      await expect(hasRights(event3Uri)).resolves.toMatchObject({ read: true, write: true });
      await expect(hasRights(event4Uri)).resolves.toMatchObject({ read: true, write: true });
    });
  });

  test('Bob remove the app and all delegated grants are deleted', async () => {
    await bob.call('registration-endpoint.remove', {
      appUri: APP_URI
    });

    // All delegated grants have been removed from Alice's storage
    await waitForExpect(async () => {
      const delegatedGrants = await alice.call('delegated-access-grants.list');
      expect(arrayOf(delegatedGrants['ldp:contains'])).toHaveLength(0);
    });

    // All delegated grants have been removed from Bob's storage
    await waitForExpect(async () => {
      const delegatedGrants = await bob.call('delegated-access-grants.list');
      expect(arrayOf(delegatedGrants['ldp:contains'])).toHaveLength(0);
    });
  });

  test('Bob receives a Delete activity when Alice deletes an event shared with him', async () => {
    await alice.call('ldp.resource.delete', { resourceUri: event3Uri });

    await waitForExpect(async () => {
      await expect(findInBobInbox('Delete', event3Uri)).resolves.toMatchObject({ actor: alice.id });
    });
  });
});
