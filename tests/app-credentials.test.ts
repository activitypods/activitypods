import urlJoin from 'url-join';
import fetch from 'node-fetch';
import { SignJWT, importJWK } from 'jose';
import { MIME_TYPES } from '@semapps/mime-types';
import { OBJECT_TYPES, ACTIVITY_TYPES } from '@semapps/activitypub';
import { connectPodProvider, clearAllData, installApp } from './initialize.ts';
import startTestApp from './test-app.ts';
import exampleManifest from './apps/example.manifest.ts';
import example2Manifest from './apps/example2.manifest.ts';
jest.setTimeout(120000);

const APP_URI = urlJoin('http://localhost:3001', 'app.json');
const APP2_URI = urlJoin('http://localhost:3002', 'app.json');

const CREDENTIAL_CONTEXT = [
  'https://www.w3.org/ns/credentials/v2',
  {
    as: 'https://www.w3.org/ns/activitystreams#',
    apods: 'http://activitypods.org/ns/core#',
    acl: 'http://www.w3.org/ns/auth/acl#'
  }
];

const base64url = (data: object) => Buffer.from(JSON.stringify(data)).toString('base64url');

// The Pod accepts an unsigned presentation of the capability
const capabilityToken = (credential: any) =>
  `${base64url({ typ: 'JWT', alg: 'none' })}.${base64url({
    '@context': CREDENTIAL_CONTEXT,
    type: 'VerifiablePresentation',
    verifiableCredential: [credential]
  })}.`;

describe('Credentials issued by apps', () => {
  let podProvider: any, appServer: any, app2Server: any, alice: any, eventUri: string, noteUri: string;
  let credential: any;
  const tokens: Record<string, string> = {};

  const getToken = async (webId: string, clientId: string) => {
    const { privateJwk } = await podProvider.call('jwk.get');
    return new SignJWT({ webid: webId, azp: clientId })
      .setProtectedHeader({ alg: 'ES256' })
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(await importJWK(privateJwk, 'ES256'));
  };

  const fetchAs = (clientId: string, url: string, method = 'GET', body?: any) =>
    fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${tokens[clientId]}`,
        Accept: MIME_TYPES.JSON,
        ...(body ? { 'Content-Type': MIME_TYPES.JSON } : {})
      },
      body: body ? JSON.stringify(body) : undefined
    });

  const issue = (clientId: string, credentialSubject: any, extra = {}) =>
    fetchAs(clientId, urlJoin(alice.id, 'vc/v0.3/credentials/issue'), 'POST', {
      credential: {
        '@context': CREDENTIAL_CONTEXT,
        type: 'VerifiableCredential',
        name: 'Event Link',
        credentialSubject,
        ...extra
      }
    });

  const readAuthorization = (uri: string) => ({
    'apods:hasAuthorization': { type: 'acl:Authorization', 'acl:mode': 'acl:Read', 'acl:accessTo': uri }
  });

  beforeAll(async () => {
    await clearAllData();

    podProvider = await connectPodProvider();

    appServer = await startTestApp({
      port: 3001,
      manifest: {
        ...exampleManifest,
        accessNeeds: {
          '@user': {
            ...exampleManifest.accessNeeds['@user'],
            required: [...exampleManifest.accessNeeds['@user'].required, 'apods:IssueCredentials']
          }
        }
      }
    });
    app2Server = await startTestApp({ port: 3002, manifest: example2Manifest });

    const actorData = require('./data/actor1.json');
    const { webId } = await podProvider.call('auth.signup', actorData);
    alice = await podProvider.call(
      'activitypub.actor.awaitCreateComplete',
      { actorUri: webId },
      { meta: { dataset: actorData.username } }
    );
    alice.call = (actionName: any, params: any, options: any = {}) =>
      podProvider.call(actionName, params, {
        ...options,
        meta: { ...options.meta, webId, dataset: actorData.username }
      });

    await installApp(alice, APP_URI);
    await installApp(alice, APP2_URI);
    tokens[APP_URI] = await getToken(alice.id, APP_URI);
    tokens[APP2_URI] = await getToken(alice.id, APP2_URI);

    const res = await fetchAs(APP_URI, alice.outbox, 'POST', {
      '@context': 'https://www.w3.org/ns/activitystreams',
      type: ACTIVITY_TYPES.CREATE,
      object: { type: OBJECT_TYPES.EVENT, name: 'Birthday party' }
    });
    const activity: any = await (await fetchAs(APP_URI, res.headers.get('location')!)).json();
    eventUri = activity.object.id || activity.object;

    const noteActivity = await alice.call('activitypub.outbox.post', {
      collectionUri: alice.outbox,
      type: ACTIVITY_TYPES.CREATE,
      object: { type: OBJECT_TYPES.NOTE, content: 'Not for the app' }
    });
    noteUri = noteActivity.object.id || noteActivity.object;
  }, 120000);

  afterAll(async () => {
    await podProvider.stop();
    await appServer.stop();
    await app2Server.stop();
  });

  test('The app issues a capability on the data it was granted', async () => {
    const res = await issue(APP_URI, {
      ...readAuthorization(eventUri),
      'apods:hasActivityGrant': { type: 'as:Join', 'as:to': { id: alice.id }, 'as:object': { id: eventUri } }
    });
    expect(res.status).toBe(200);
    credential = await res.json();
    expect(credential).toMatchObject({ issuer: alice.id, 'as:generator': { id: APP_URI } });

    // Anyone can read the event with the capability
    const eventRes = await fetch(eventUri, {
      headers: { Authorization: `Bearer ${capabilityToken(credential)}`, Accept: MIME_TYPES.JSON }
    });
    expect(eventRes.status).toBe(200);
  });

  test('The app cannot give access to data it was not granted', async () => {
    let res = await issue(APP_URI, readAuthorization(noteUri));
    expect(res.status).toBe(403);

    res = await issue(APP_URI, {
      'apods:hasAuthorization': { type: 'acl:Authorization', 'acl:mode': 'acl:Control', 'acl:accessTo': alice.id }
    });
    expect(res.status).toBe(403);

    res = await issue(APP_URI, {
      'apods:hasActivityGrant': { type: 'as:Join', 'as:to': { id: alice.id }, 'as:object': { id: noteUri } }
    });
    expect(res.status).toBe(403);
  });

  test('The app cannot sign an existing credential, or in the name of someone else', async () => {
    let res = await issue(APP_URI, readAuthorization(eventUri), { id: urlJoin(alice.id, 'fake-credential') });
    expect(res.status).toBe(403);

    res = await issue(APP_URI, readAuthorization(eventUri), { issuer: 'http://localhost:3000/bob' });
    expect(res.status).toBe(403);
  });

  test('An app without the special right cannot issue credentials', async () => {
    const res = await issue(APP2_URI, readAuthorization(eventUri));
    expect(res.status).toBe(403);
  });

  test('The app lists the credentials it issued, and only them', async () => {
    // Issued by Alice herself
    await alice.call('crypto.vc.issuer.createVC', {
      credential: { '@context': CREDENTIAL_CONTEXT, type: 'VerifiableCredential', credentialSubject: readAuthorization(noteUri) }
    });

    let res = await fetchAs(APP_URI, urlJoin(alice.id, 'vc/v0.3/credentials'));
    expect(res.status).toBe(200);
    const credentials: any = await res.json();
    expect(credentials).toHaveLength(1);
    expect(credentials[0]).toMatchObject({ id: credential.id, name: 'Event Link' });

    res = await fetchAs(APP2_URI, urlJoin(alice.id, 'vc/v0.3/credentials'));
    expect(res.status).toBe(403);
  });

  test('Only the app which issued a credential can revoke it', async () => {
    let res = await fetchAs(APP2_URI, credential.id, 'DELETE');
    expect(res.status).toBe(403);

    res = await fetchAs(APP_URI, credential.id, 'DELETE');
    expect(res.status).toBe(204);

    const eventRes = await fetch(eventUri, {
      headers: { Authorization: `Bearer ${capabilityToken(credential)}`, Accept: MIME_TYPES.JSON }
    });
    expect(eventRes.status).not.toBe(200);
  });
});
