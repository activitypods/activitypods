import urlJoin from 'url-join';
import waitForExpect from 'wait-for-expect';
import { OBJECT_TYPES } from '@semapps/activitypub';
import { MIME_TYPES } from '@semapps/mime-types';
import { connectPodProvider, clearAllData } from './initialize.ts';
import { arrayOf, hasPermissions } from './utils.ts';
import * as CONFIG from './config.ts';
jest.setTimeout(100000);

describe('Test access to groups data through roles', () => {
  let podProvider: any,
    alice: any,
    bob: any,
    craig: any,
    groupWebId: string,
    containerUri: string,
    eventUri: string,
    event2Uri: string;

  const callAsGroup = (actionName: string, params: any) =>
    podProvider.call(actionName, params, { meta: { webId: groupWebId, dataset: 'acme' } });

  const hasRights = async (actor: any, rights: any, resourceUri = eventUri, type = 'resource') =>
    hasPermissions(podProvider, resourceUri, rights, actor.id, type);

  const getRoleGrants = async () => {
    const container = await podProvider.call('access-grants.list', {
      filters: { 'http://www.w3.org/ns/solid/interop#derivedFromRoleRegistration': await getRoleUri('member') },
      webId: groupWebId
    });
    return arrayOf(container['ldp:contains']);
  };

  const getGrantees = async () => (await getRoleGrants()).map((grant: any) => grant['interop:grantee']).sort();

  const shareWithMembers = async (accessModes: string[], resourceUri = eventUri) =>
    callAsGroup('access-authorizations.addForSingleResource', {
      resourceUri,
      grantee: await getRoleUri('member'),
      accessModes,
      webId: groupWebId
    });

  const call = (actor: any, actionName: string, params: any) =>
    podProvider.call(actionName, params, { meta: { webId: actor.id } });

  const getRoleUri = (role: string) => podProvider.call('role-registrations.getUri', { podWebId: groupWebId, role });

  // The registries, the registered applications and the private type index
  const getRegistries = async () => {
    const registries = [];
    for (const service of [
      'registry-set',
      'data-registry',
      'auth-registry',
      'agent-registry',
      'solid-preferences-file'
    ]) {
      const uri = await callAsGroup(`${service}.waitForResourceCreation`, { webId: groupWebId });
      registries.push({ uri, type: 'resource' });
    }
    registries.push({
      uri: await callAsGroup('type-indexes.getPrivateIndex', { webId: groupWebId }),
      type: 'resource'
    });
    for (const service of ['access-authorizations', 'app-registrations', 'applications', 'type-registrations']) {
      const uri = await callAsGroup(`${service}.getContainerUri`, { webId: groupWebId });
      registries.push({ uri, type: 'container' });
    }
    return registries;
  };

  const canReadRegistries = async (actor: any) =>
    Promise.all(
      (await getRegistries()).map(({ uri, type }) =>
        podProvider.call('permissions.has', { uri, type, mode: 'acl:Read', webId: actor.id })
      )
    );

  const addToRole = async (actor: any, role: string) =>
    podProvider.call('role-registrations.addMember', {
      roleRegistrationUri: await getRoleUri(role),
      agentUri: actor.id
    });

  const removeFromRole = async (actor: any, role: string) =>
    podProvider.call('role-registrations.removeMember', {
      roleRegistrationUri: await getRoleUri(role),
      agentUri: actor.id
    });

  beforeAll(async () => {
    await clearAllData();

    podProvider = await connectPodProvider();

    const actors = [];
    for (let i = 1; i <= 3; i++) {
      const actorData = require(`./data/actor${i}.json`);
      const { webId, token } = await podProvider.call('auth.signup', actorData);
      const actor = await podProvider.call(
        'activitypub.actor.awaitCreateComplete',
        { actorUri: webId },
        { meta: { dataset: actorData.username } }
      );
      actors.push({ ...actor, token });
    }
    [alice, bob, craig] = actors;

    await call(alice, 'groups.create', { id: 'acme', type: 'foaf:Organization' });
    groupWebId = urlJoin(new URL(alice.id).origin, 'acme');
  }, 100000);

  afterAll(async () => {
    await podProvider.stop();
  });

  test('Owner and Admin roles have the ManageAccess special right', async () => {
    for (const role of ['owner', 'admin']) {
      const roleRegistration = await podProvider.call('role-registrations.get', {
        resourceUri: await getRoleUri(role),
        webId: 'system'
      });
      expect(arrayOf(roleRegistration['interop:hasSpecialRight'])).toContain('interop:ManageAccess');
    }
  });

  test('Only the roles with the ManageAccess right can read the registries', async () => {
    await expect(canReadRegistries(alice)).resolves.not.toContain(false);
    await expect(canReadRegistries(bob)).resolves.not.toContain(true);

    await addToRole(bob, 'member');
    await expect(canReadRegistries(bob)).resolves.not.toContain(true);
  });

  test('A member of the Admin role can read the registries, but not modify them', async () => {
    await addToRole(craig, 'admin');
    await expect(canReadRegistries(craig)).resolves.not.toContain(false);

    for (const { uri, type } of await getRegistries()) {
      await expect(
        podProvider.call('permissions.has', { uri, type, mode: 'acl:Update', webId: craig.id })
      ).resolves.toBe(false);
    }
  });

  test('Removing someone from the Admin role removes its access to the registries', async () => {
    await removeFromRole(craig, 'admin');
    await expect(canReadRegistries(craig)).resolves.not.toContain(true);
    await expect(
      podProvider.call('role-registrations.getMembers', { podWebId: groupWebId })
    ).resolves.not.toHaveProperty(craig.id);
  });

  test('A custom role extending the Admin role gives access to the registries', async () => {
    const adminUri = await getRoleUri('admin');
    await podProvider.call('role-registrations.createRole', {
      podWebId: groupWebId,
      slug: 'moderator',
      role: { 'skos:prefLabel': 'Moderator', 'interop:hasMember': bob.id }
    });
    await expect(canReadRegistries(bob)).resolves.not.toContain(true);

    await podProvider.call('role-registrations.updateRole', {
      resourceUri: await getRoleUri('moderator'),
      role: { 'interop:extendsRole': adminUri }
    });
    await expect(canReadRegistries(bob)).resolves.not.toContain(false);
  });

  test('Deleting a role removes the access it gave to the registries', async () => {
    await podProvider.call('role-registrations.deleteRole', {
      podWebId: groupWebId,
      resourceUri: await getRoleUri('moderator')
    });
    await expect(canReadRegistries(bob)).resolves.not.toContain(true);

    const members = await podProvider.call('role-registrations.getMembers', { podWebId: groupWebId });
    expect(Object.keys(members).sort()).toEqual([alice.id, bob.id].sort());
  });

  test('A resource of the group can be shared with a role', async () => {
    containerUri = await callAsGroup('data-registrations.generateFromShapeTree', {
      shapeTreeUri: urlJoin(CONFIG.SHAPE_REPOSITORY_URL!, 'shapetrees/as/Event'),
      podWebId: groupWebId
    });
    eventUri = await callAsGroup('ldp.container.post', {
      containerUri,
      resource: { type: OBJECT_TYPES.EVENT, name: 'General assembly' },
      contentType: MIME_TYPES.JSON,
      webId: groupWebId
    });

    await expect(hasRights(bob, { read: true })).resolves.toMatchObject({ read: false });

    await shareWithMembers(['acl:Read']);

    const authorizations = await callAsGroup('access-authorizations.listForSingleResource', { resourceUri: eventUri });
    expect(authorizations).toHaveLength(1);
    expect(authorizations[0]['interop:grantee']).toBe(await getRoleUri('member'));

    await expect(hasRights(bob, { read: true, write: true })).resolves.toMatchObject({ read: true, write: false });
    await expect(hasRights(craig, { read: true })).resolves.toMatchObject({ read: false });
  });

  test('Each member of the role gets an access grant', async () => {
    const memberRoleUri = await getRoleUri('member');
    const grants = await getRoleGrants();
    expect(grants.map((grant: any) => grant['interop:grantee']).sort()).toEqual([alice.id, bob.id].sort());
    for (const grant of grants) {
      expect(grant).toMatchObject({
        'interop:dataOwner': groupWebId,
        'interop:grantedBy': groupWebId,
        'interop:scopeOfGrant': 'interop:SelectedFromRegistry',
        'interop:hasDataInstance': eventUri,
        'interop:accessMode': 'acl:Read'
      });
      expect(grant['interop:derivedFromRoleRegistration']).toBe(memberRoleUri);
    }

    const bobGrant = grants.find((grant: any) => grant['interop:grantee'] === bob.id);
    const registration = await podProvider.call('social-agent-registrations.getForAgent', {
      agentUri: bob.id,
      podWebId: groupWebId
    });
    expect(arrayOf(registration['interop:hasAccessGrant'])).toContain(bobGrant.id);
  });

  test('A member removed from the role loses the access and the grant', async () => {
    await removeFromRole(bob, 'member');

    await expect(hasRights(bob, { read: true })).resolves.toMatchObject({ read: false });
    await expect(getGrantees()).resolves.toEqual([alice.id]);
  });

  test('A member added to a role extending the shared role gets the access and a grant', async () => {
    await podProvider.call('role-registrations.createRole', {
      podWebId: groupWebId,
      slug: 'volunteer',
      role: { 'skos:prefLabel': 'Volunteer', 'interop:hasMember': craig.id }
    });

    await expect(hasRights(craig, { read: true })).resolves.toMatchObject({ read: true });
    await expect(getGrantees()).resolves.toEqual([alice.id, craig.id].sort());
  });

  test('Changing the access modes recreates the grants', async () => {
    const oldGrants = await getRoleGrants();

    await shareWithMembers(['acl:Read', 'acl:Write']);

    await expect(hasRights(craig, { read: true, write: true })).resolves.toMatchObject({ read: true, write: true });

    const grants = await getRoleGrants();
    expect(grants).toHaveLength(2);
    for (const grant of grants) {
      expect(arrayOf(grant['interop:accessMode']).sort()).toEqual(['acl:Delete', 'acl:Read', 'acl:Update']);
      expect(oldGrants.map((g: any) => g.id)).not.toContain(grant.id);
    }
  });

  test('Allowing the role to delegate recreates the grants', async () => {
    const oldGrants = await getRoleGrants();

    await callAsGroup('access-authorizations.addForSingleResource', {
      resourceUri: eventUri,
      grantee: await getRoleUri('member'),
      accessModes: ['acl:Read', 'acl:Write'],
      delegationAllowed: true,
      webId: groupWebId
    });

    const grants = await getRoleGrants();
    expect(grants).toHaveLength(2);
    for (const grant of grants) {
      expect(`${grant['interop:delegationAllowed']}`).toBe('true');
      expect(oldGrants.map((g: any) => g.id)).not.toContain(grant.id);
    }

    // Back to the previous state, for the next tests
    await shareWithMembers(['acl:Read', 'acl:Write']);
    for (const grant of await getRoleGrants()) {
      expect(grant['interop:delegationAllowed']).toBeUndefined();
    }
  });

  test('Sharing another resource with the same access modes replaces the grants', async () => {
    event2Uri = await callAsGroup('ldp.container.post', {
      containerUri,
      resource: { type: OBJECT_TYPES.EVENT, name: 'Board meeting' },
      contentType: MIME_TYPES.JSON,
      webId: groupWebId
    });
    const oldGrants = await getRoleGrants();

    await shareWithMembers(['acl:Read', 'acl:Write'], event2Uri);

    await expect(hasRights(craig, { read: true }, event2Uri)).resolves.toMatchObject({ read: true });
    await expect(hasRights(craig, { read: true })).resolves.toMatchObject({ read: true });

    const grants = await getRoleGrants();
    expect(grants).toHaveLength(2);
    for (const grant of grants) {
      expect(arrayOf(grant['interop:hasDataInstance']).sort()).toEqual([eventUri, event2Uri].sort());
      const oldGrant = oldGrants.find((g: any) => g['interop:grantee'] === grant['interop:grantee']);
      expect(grant['interop:replaces']).toBe(oldGrant.id);
    }
  });

  test('Unsharing the resources removes the access and the grants', async () => {
    await callAsGroup('access-authorizations.removeForSingleResource', {
      resourceUri: eventUri,
      grantee: await getRoleUri('member'),
      webId: groupWebId
    });

    await expect(hasRights(craig, { read: true })).resolves.toMatchObject({ read: false });
    await expect(hasRights(craig, { read: true }, event2Uri)).resolves.toMatchObject({ read: true });
    await expect(getGrantees()).resolves.toEqual([alice.id, craig.id].sort());

    await callAsGroup('access-authorizations.removeForSingleResource', {
      resourceUri: event2Uri,
      grantee: await getRoleUri('member'),
      webId: groupWebId
    });

    await expect(hasRights(craig, { read: true }, event2Uri)).resolves.toMatchObject({ read: false });
    await expect(getRoleGrants()).resolves.toHaveLength(0);

    await waitForExpect(async () => {
      const registration = await podProvider.call('social-agent-registrations.getForAgent', {
        agentUri: craig.id,
        podWebId: groupWebId
      });
      expect(arrayOf(registration?.['interop:hasAccessGrant'])).toHaveLength(0);
    });
  });

  test('A direct share with the same content as a role share is kept apart', async () => {
    await shareWithMembers(['acl:Read'], event2Uri);
    await callAsGroup('access-authorizations.addForSingleResource', {
      resourceUri: event2Uri,
      grantee: craig.id,
      accessModes: ['acl:Read'],
      webId: groupWebId
    });
    await expect(getGrantees()).resolves.toEqual([alice.id, craig.id].sort());

    await callAsGroup('access-authorizations.removeForSingleResource', {
      resourceUri: event2Uri,
      grantee: await getRoleUri('member'),
      webId: groupWebId
    });

    await expect(getRoleGrants()).resolves.toHaveLength(0);
    await expect(hasRights(craig, { read: true }, event2Uri)).resolves.toMatchObject({ read: true });

    const directGrant = await podProvider.call('access-grants.getByResourceUri', {
      resourceUri: event2Uri,
      webId: groupWebId
    });
    expect(directGrant).toMatchObject({ 'interop:grantee': craig.id, 'interop:hasDataInstance': event2Uri });
    expect(directGrant['interop:derivedFromRoleRegistration']).toBeUndefined();
  });

  test('All the data of a type can be shared with a role, including write right', async () => {
    const shapeTreeUri = urlJoin(CONFIG.SHAPE_REPOSITORY_URL!, 'shapetrees/as/Event');
    await callAsGroup('access-authorizations.addForShapeTree', {
      shapeTreeUri,
      grantee: await getRoleUri('member'),
      accessModes: ['acl:Read', 'acl:Write'],
      webId: groupWebId
    });

    const grants = await getRoleGrants();
    expect(grants.map((grant: any) => grant['interop:grantee']).sort()).toEqual([alice.id, craig.id].sort());
    for (const grant of grants) {
      expect(grant).toMatchObject({ 'interop:scopeOfGrant': 'interop:AllFromRegistry' });
    }

    await expect(hasRights(craig, { read: true, write: true })).resolves.toMatchObject({ read: true, write: true });
    await expect(hasRights(bob, { read: true })).resolves.toMatchObject({ read: false });

    const craigEventUri = await podProvider.call(
      'ldp.container.post',
      {
        containerUri,
        resource: { type: OBJECT_TYPES.EVENT, name: 'Workshop' },
        contentType: MIME_TYPES.JSON,
        webId: craig.id
      },
      { meta: { webId: craig.id, dataset: 'acme' } }
    );
    await expect(hasRights(craig, { read: true }, craigEventUri)).resolves.toMatchObject({ read: true });

    await removeFromRole(craig, 'volunteer');
    await expect(hasRights(craig, { read: true })).resolves.toMatchObject({ read: false });
    await expect(getGrantees()).resolves.toEqual([alice.id]);

    await callAsGroup('access-authorizations.removeForShapeTree', {
      shapeTreeUri,
      grantee: await getRoleUri('member'),
      webId: groupWebId
    });
    await expect(getRoleGrants()).resolves.toHaveLength(0);
  });

  test('The admins can read the registries and have full access to the data of the group', async () => {
    const resourcesUris = [containerUri, eventUri];
    for (const service of ['registry-set', 'data-registry', 'auth-registry']) {
      resourcesUris.push(await callAsGroup(`${service}.waitForResourceCreation`, { webId: groupWebId }));
    }
    const authorizationsUri = await callAsGroup('access-authorizations.getContainerUri', { webId: groupWebId });
    resourcesUris.push(authorizationsUri);

    const authorizations = await callAsGroup('access-authorizations.list', { webId: groupWebId });
    resourcesUris.push(arrayOf(authorizations['ldp:contains'])[0].id);

    const canRead = async (actor: any) =>
      Promise.all(
        resourcesUris.map(
          async uri =>
            (
              await hasRights(
                actor,
                { read: true },
                uri,
                [containerUri, authorizationsUri].includes(uri) ? 'container' : 'resource'
              )
            ).read
        )
      );

    await expect(canRead(bob)).resolves.not.toContain(true);

    await addToRole(bob, 'admin');
    await expect(canRead(bob)).resolves.not.toContain(false);
    await expect(hasRights(bob, { write: true })).resolves.toMatchObject({ write: true });
    await expect(canRead(craig)).resolves.not.toContain(true);

    // Through an authorization of the role, so that the applications of the admins also get access
    const adminGrants = await podProvider.call('access-grants.list', {
      filters: {
        'http://www.w3.org/ns/solid/interop#derivedFromRoleRegistration': await getRoleUri('admin'),
        'http://www.w3.org/ns/solid/interop#grantee': bob.id,
        'http://www.w3.org/ns/solid/interop#hasDataRegistration': containerUri
      },
      webId: groupWebId
    });
    expect(arrayOf(adminGrants['ldp:contains'])).toHaveLength(1);

    await removeFromRole(bob, 'admin');
    await expect(canRead(bob)).resolves.not.toContain(true);

    // A custom role may get or lose the ManageAccess right
    await podProvider.call('role-registrations.createRole', {
      podWebId: groupWebId,
      slug: 'auditor',
      role: { 'skos:prefLabel': 'Auditor', 'interop:hasMember': bob.id }
    });
    await expect(canRead(bob)).resolves.not.toContain(true);

    const auditorUri = await getRoleUri('auditor');
    await podProvider.call('role-registrations.updateRole', {
      resourceUri: auditorUri,
      role: { 'interop:hasSpecialRight': ['interop:ManageAccess'] }
    });
    await expect(canRead(bob)).resolves.not.toContain(false);

    await podProvider.call('role-registrations.deleteRole', { podWebId: groupWebId, resourceUri: auditorUri });
    await expect(canRead(bob)).resolves.not.toContain(true);
  });
});
