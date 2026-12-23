import urlJoin from 'url-join';
import { MIME_TYPES } from '@semapps/mime-types';

import { connectPodProvider, clearAllData, installApp, createActor } from './initialize.ts';
import startTestApp from './test-app.ts';
import exampleManifest from './apps/example.manifest.ts';
import exampleV2Manifest from './apps/example-v2.manifest.ts';
import * as CONFIG from './config.ts';
jest.setTimeout(80000);
const APP_URI = 'http://localhost:3001/app.json';

describe('Test app upgrade', () => {
  let podProvider: any,
    alice: any,
    appServer: any,
    oldApp: any,
    app: any,
    requiredAccessNeedGroup: any,
    optionalAccessNeedGroup;

  beforeAll(async () => {
    await clearAllData();

    podProvider = await connectPodProvider();

    appServer = await startTestApp({ port: 3001, manifest: exampleManifest });

    alice = await createActor(podProvider, 'alice');

    await installApp(alice, APP_URI);
  }, 80000);

  afterAll(async () => {
    await podProvider.stop();
    await appServer.stop();
  });

  test('Application description is modified', async () => {
    oldApp = await podProvider.call('ldp.resource.get', {
      resourceUri: APP_URI,
      accept: MIME_TYPES.JSON
    });

    appServer.setManifest(exampleV2Manifest);

    app = await podProvider.call('ldp.resource.get', {
      resourceUri: APP_URI,
      accept: MIME_TYPES.JSON
    });
    expect(app).toMatchObject({
      'interop:applicationName': 'Example App v2'
    });
  });

  test('Access needs have been changed', async () => {
    // The access need groups URIs have changed after upgrade (for the required access needs)
    expect(app['interop:hasAccessNeedGroup']).not.toEqual(oldApp['interop:hasAccessNeedGroup']);

    for (const accessNeedUri of app['interop:hasAccessNeedGroup']) {
      const accessNeedGroup = await podProvider.call('ldp.resource.get', {
        resourceUri: accessNeedUri,
        accept: MIME_TYPES.JSON
      });
      if (accessNeedGroup['interop:accessNecessity'] === 'interop:AccessRequired') {
        requiredAccessNeedGroup = accessNeedGroup;
      } else {
        optionalAccessNeedGroup = accessNeedGroup;
      }
    }
    expect(requiredAccessNeedGroup).toMatchObject({
      type: 'interop:AccessNeedGroup',
      'interop:accessNecessity': 'interop:AccessRequired',
      'interop:accessScenario': 'interop:PersonalAccess',
      'interop:authenticatedAs': 'interop:SocialAgent',
      'interop:hasAccessNeed': expect.anything()
    });

    // We reduced the number of special rights from 6 to 5
    expect(requiredAccessNeedGroup['apods:hasSpecialRights']).toHaveLength(5);

    const [accessNeedUri] = requiredAccessNeedGroup['interop:hasAccessNeed'];
    const accessNeed = await podProvider.call('ldp.resource.get', {
      resourceUri: accessNeedUri,
      accept: MIME_TYPES.JSON
    });

    expect(accessNeed).toMatchObject({
      type: 'interop:AccessNeed',
      'interop:registeredShapeTree': urlJoin(CONFIG.SHAPE_REPOSITORY_URL, 'shapetrees/as/Event'),
      'interop:accessNecessity': 'interop:AccessRequired'
    });

    // We removed acl:Control permissions
    expect(accessNeed['interop:accessMode']).toEqual(['acl:Create', 'acl:Delete', 'acl:Read', 'acl:Update']);
  });

  test('User upgrade and accept all required access needs', async () => {
    await expect(
      alice.call('registration-endpoint.upgrade', {
        appUri: APP_URI,
        acceptedAccessNeeds: requiredAccessNeedGroup['interop:hasAccessNeed'],
        acceptedSpecialRights: requiredAccessNeedGroup['apods:hasSpecialRights']
      })
    ).resolves.not.toThrow();
  });

  test('The app is stored again on upgrade, even if nothing changed', async () => {
    await alice.call('triplestore.update', { query: `DROP GRAPH <${APP_URI}>`, dataset: 'alice', webId: 'system' });

    await alice.call('registration-endpoint.upgrade', { appUri: APP_URI, acceptAllRequirements: true });

    await expect(alice.call('ldp.remote.getStored', { resourceUri: APP_URI, webId: alice.id })).resolves.toMatchObject({
      'interop:applicationName': 'Example App v2'
    });
  });
});
