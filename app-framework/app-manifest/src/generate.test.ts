import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { generateDocuments } from './generate.ts';
import { addNeed, parseManifest, removeNeed, SPECIAL_RIGHTS, type AppManifest } from './manifest.ts';

const NOTE = 'https://shapes.activitypods.org/shapetrees/as/Note';
const PROFILE = 'https://shapes.activitypods.org/shapetrees/as/Profile';
const BASE_URL = 'https://app.example/';

const manifest: AppManifest = {
  name: 'Example',
  description: { en: 'An example', fr: 'Un exemple' },
  accessNeeds: {
    '@user': {
      required: [
        { shapeTreeUri: NOTE, accessMode: ['acl:Read', 'acl:Write'] },
        { shapeTreeUri: PROFILE, accessMode: 'acl:Read' },
        'apods:ReadInbox'
      ]
    }
  }
};

const groups = (documents: Record<string, any>) => documents['app.json']['interop:hasAccessNeedGroup'];

test('the client ID document is the one the Pod provider expects', () => {
  const app: any = generateDocuments(manifest, BASE_URL)['app.json'];
  assert.equal(app.client_id, 'https://app.example/app.json');
  assert.ok(app['@context'].includes('https://www.w3.org/ns/solid/oidc-context.jsonld'));
  assert.deepEqual(app.redirect_uris, ['https://app.example/login']);
  assert.equal(app['interop:hasAuthorizationCallbackEndpoint'], 'https://app.example/login?register_app=true');
  assert.equal(app.inbox, undefined);
});

test('the name may be given per language', () => {
  const app: any = generateDocuments({ ...manifest, name: { fr: 'Exemple', en: 'Example' } }, BASE_URL)['app.json'];
  assert.deepEqual(app['interop:applicationName'], [
    { '@value': 'Exemple', '@language': 'fr' },
    { '@value': 'Example', '@language': 'en' }
  ]);
  assert.equal(app['oidc:client_name'], 'Example');
});

test('the groups link to documents that are generated', () => {
  const documents: Record<string, any> = generateDocuments(manifest, BASE_URL);
  assert.equal(groups(documents).length, 1);
  const group = documents[groups(documents)[0].replace(BASE_URL, '')];
  assert.equal(group['interop:accessNecessity'], 'interop:AccessRequired');
  assert.deepEqual(group['apods:hasSpecialRights'], ['apods:ReadInbox']);
  assert.equal(group['interop:hasAccessNeed'].length, 2);
  for (const uri of group['interop:hasAccessNeed']) {
    assert.equal(documents[uri.replace(BASE_URL, '')]['interop:accessNecessity'], 'interop:AccessRequired');
  }
});

test('no group is generated for an empty necessity', () => {
  const documents = generateDocuments(
    { ...manifest, accessNeeds: { '@user': { required: [], optional: [] } } },
    BASE_URL
  );
  assert.deepEqual(Object.keys(documents), ['app.json']);
});

test('the creator access modes are added to the access need, without changing the URIs of the other needs', () => {
  const needPaths = (documents: Record<string, any>) =>
    Object.keys(documents).filter(path => path.startsWith('access-needs/need-'));
  const before = generateDocuments(manifest, BASE_URL);
  const after = generateDocuments(
    {
      ...manifest,
      accessNeeds: {
        '@user': {
          required: [
            {
              shapeTreeUri: NOTE,
              accessMode: ['acl:Read', 'acl:Create'],
              creatorAccessMode: ['acl:Update', 'acl:Delete']
            },
            { shapeTreeUri: PROFILE, accessMode: 'acl:Read' },
            'apods:ReadInbox'
          ]
        }
      }
    },
    BASE_URL
  );
  const notePath = needPaths(after).find(path => (after as any)[path]['interop:registeredShapeTree'] === NOTE)!;
  assert.deepEqual((after as any)[notePath]['interop:creatorAccessMode'], ['acl:Delete', 'acl:Update']);
  const profilePath = needPaths(after).find(path => (after as any)[path]['interop:registeredShapeTree'] === PROFILE);
  assert.ok(needPaths(before).includes(profilePath!));
});

test('an invalid creator access mode is refused', () => {
  assert.throws(() =>
    parseManifest(
      '{"name":"x","description":"x","accessNeeds":{"required":[{"shapeTreeUri":"https://a.b/c","accessMode":"acl:Read","creatorAccessMode":"write"}]}}'
    )
  );
});

test('changing an access need changes the URI of the group', () => {
  const changed = addNeed(manifest, { shapeTreeUri: NOTE, accessMode: 'acl:Read' }, 'required');
  assert.notDeepEqual(groups(generateDocuments(changed, BASE_URL)), groups(generateDocuments(manifest, BASE_URL)));
});

test('changing a special right changes the URI of the group', () => {
  const changed = addNeed(manifest, 'apods:PostOutbox', 'required');
  assert.notDeepEqual(groups(generateDocuments(changed, BASE_URL)), groups(generateDocuments(manifest, BASE_URL)));
});

test('an unchanged access need keeps its URI when another one is removed', () => {
  const before = Object.keys(generateDocuments(manifest, BASE_URL));
  const after = Object.keys(generateDocuments(removeNeed(manifest, NOTE), BASE_URL));
  assert.equal(after.filter(path => path.includes('need-') && before.includes(path)).length, 1);
});

test('the order of the access needs does not change the URIs', () => {
  const reordered = {
    ...manifest,
    accessNeeds: { '@user': { required: [...manifest.accessNeeds['@user'].required!].reverse() } }
  };
  assert.deepEqual(groups(generateDocuments(reordered, BASE_URL)), groups(generateDocuments(manifest, BASE_URL)));
});

test('the file names do not depend on the URL of the app', () => {
  assert.deepEqual(
    Object.keys(generateDocuments(manifest, 'http://localhost:5173/')),
    Object.keys(generateDocuments(manifest, BASE_URL))
  );
});

test('adding an existing access need replaces it', () => {
  const updated = addNeed(manifest, { shapeTreeUri: NOTE, accessMode: 'acl:Read' }, 'optional');
  assert.equal(updated.accessNeeds['@user'].required!.length, 2);
  assert.deepEqual(updated.accessNeeds['@user'].optional, [{ shapeTreeUri: NOTE, accessMode: 'acl:Read' }]);
});

test('invalid manifests are rejected', () => {
  assert.throws(() => parseManifest('{"description":"x"}'), /"name"/);
  assert.throws(
    () => parseManifest('{"name":"x","description":"x","accessNeeds":{"required":["apods:Nope"]}}'),
    /Nope/
  );
  assert.throws(
    () =>
      parseManifest(
        '{"name":"x","description":"x","accessNeeds":{"required":[{"shapeTreeUri":"https://a.b/c","accessMode":"read"}]}}'
      ),
    /accessMode/
  );
});

test('the JSON schema lists the same special rights', () => {
  const schema = JSON.parse(readFileSync(new URL('../schema.json', import.meta.url), 'utf8'));
  assert.deepEqual(schema.definitions.accessNeeds.items.oneOf[0].enum, Object.keys(SPECIAL_RIGHTS));
});

test('the needs of a storage are in their own groups, once its URI is known', () => {
  const STORAGE = 'https://pod.example/group/data';
  const withStorage: AppManifest = {
    ...manifest,
    accessNeeds: {
      ...manifest.accessNeeds,
      app: { required: [{ shapeTreeUri: NOTE, accessMode: 'acl:Read' }] }
    }
  };
  assert.equal(groups(generateDocuments(withStorage, BASE_URL)).length, 1);

  const documents: Record<string, any> = generateDocuments(withStorage, BASE_URL, { storages: { app: STORAGE } });
  const [personal, targeted] = groups(documents).map((uri: string) => documents[uri.replace(BASE_URL, '')]);
  assert.equal(personal['interop:targetStorage'], undefined);
  assert.equal(targeted['interop:targetStorage'], STORAGE);
  assert.equal(targeted['interop:hasAccessNeed'].length, 1);
});

test('a manifest without storages is read as the needs of the user', () => {
  const parsed = parseManifest(JSON.stringify({ ...manifest, accessNeeds: manifest.accessNeeds['@user'] }));
  assert.deepEqual(Object.keys(parsed.accessNeeds), ['@user']);
  assert.deepEqual(generateDocuments(parsed, BASE_URL), generateDocuments(manifest, BASE_URL));
});

test('a need for a single resource shared with the public and a storage', () => {
  const STORAGE = 'https://pod.example/group/data';
  const sharing: AppManifest = {
    ...manifest,
    accessNeeds: {
      '@user': {
        optional: [
          { shapeTreeUri: PROFILE, accessMode: 'acl:Read', singleInstance: true, shareWith: ['public', 'org'] }
        ]
      },
      org: { required: [{ shapeTreeUri: NOTE, accessMode: 'acl:Read' }] }
    }
  };
  parseManifest(JSON.stringify(sharing));

  const documents: Record<string, any> = generateDocuments(sharing, BASE_URL, { storages: { org: STORAGE } });
  const need = Object.values(documents).find((doc: any) => doc['interop:registeredShapeTree'] === PROFILE);
  assert.equal(need['interop:singleInstance'], true);
  assert.equal(need['interop:preferredScope'], 'interop:SelectedFromRegistry');
  assert.deepEqual(need['interop:shareWith'], [STORAGE, 'foaf:Agent'].sort());
  assert.equal(need['interop:accessNecessity'], 'interop:AccessOptional');

  // Without the URI of the storage, the resource cannot be shared as asked
  const withoutStorage: Record<string, any> = generateDocuments(sharing, BASE_URL);
  assert.ok(!Object.values(withoutStorage).some((doc: any) => doc['interop:registeredShapeTree'] === PROFILE));
});

test('sharing a resource requires a single instance and a known target', () => {
  const parse = (need: object) =>
    parseManifest(JSON.stringify({ name: 'x', description: 'x', accessNeeds: { '@user': { optional: [need] } } }));
  assert.throws(() => parse({ shapeTreeUri: PROFILE, accessMode: 'acl:Read', shareWith: 'public' }), /singleInstance/);
  assert.throws(
    () => parse({ shapeTreeUri: PROFILE, accessMode: 'acl:Read', singleInstance: true, shareWith: 'org' }),
    /shareWith/
  );
  assert.doesNotThrow(() => parse({ shapeTreeUri: PROFILE, accessMode: 'acl:Read', singleInstance: true }));
});

test('acl:Write and acl:Append are converted to the SAI modes, without changing the URIs', () => {
  const documents: Record<string, any> = generateDocuments(manifest, BASE_URL);
  const needs = Object.values(documents).filter((d: any) => d.type === 'interop:AccessNeed');
  const note: any = needs.find((n: any) => n['interop:registeredShapeTree'] === NOTE);
  assert.deepEqual(note['interop:accessMode'], ['acl:Create', 'acl:Delete', 'acl:Read', 'acl:Update']);

  const single: any = Object.values(
    generateDocuments(
      {
        ...manifest,
        accessNeeds: {
          '@user': { required: [{ shapeTreeUri: NOTE, accessMode: ['acl:Append'], singleInstance: true }] }
        }
      },
      BASE_URL
    )
  ).find((d: any) => d.type === 'interop:AccessNeed');
  assert.deepEqual(single['interop:accessMode'], ['acl:Update']);

  const sai: any = Object.values(
    generateDocuments(
      {
        ...manifest,
        accessNeeds: {
          '@user': {
            required: [{ shapeTreeUri: NOTE, accessMode: ['acl:Read', 'acl:Create', 'acl:Update', 'acl:Delete'] }]
          }
        }
      },
      BASE_URL
    )
  ).find((d: any) => d.type === 'interop:AccessNeed');
  assert.notEqual(sai.id, note.id);
});
