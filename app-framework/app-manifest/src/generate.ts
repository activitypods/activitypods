import { createHash } from 'node:crypto';
import {
  isSpecialRight,
  normalizeAccessNeeds,
  PUBLIC,
  USER_STORAGE,
  type AppManifest,
  type Necessity,
  type ShapeTreeNeed,
  type Translatable
} from './manifest.ts';

// SAI modes are exclusive: acl:Write and acl:Append are converted, but still used to compute the URIs of the needs
const toSaiModes = (modes: string[], onResource: boolean) =>
  [
    ...new Set(
      modes.flatMap(mode => {
        if (mode === 'acl:Write')
          return onResource ? ['acl:Update', 'acl:Delete'] : ['acl:Create', 'acl:Update', 'acl:Delete'];
        if (mode === 'acl:Append') return onResource ? ['acl:Update'] : ['acl:Create'];
        return [mode];
      })
    )
  ].sort();

export const CLIENT_DOCUMENT = 'app.json';

const NECESSITIES: Record<Necessity, string> = {
  required: 'interop:AccessRequired',
  optional: 'interop:AccessOptional'
};

const NEED_CONTEXT = {
  acl: 'http://www.w3.org/ns/auth/acl#',
  interop: 'http://www.w3.org/ns/solid/interop#',
  type: '@type',
  'interop:registeredShapeTree': { '@type': '@id' },
  'interop:accessMode': { '@type': '@id' },
  'interop:creatorAccessMode': { '@type': '@id' },
  'interop:accessNecessity': { '@type': '@id' },
  'interop:preferredScope': { '@type': '@id' },
  'interop:shareWith': { '@type': '@id' },
  foaf: 'http://xmlns.com/foaf/0.1/'
};

const GROUP_CONTEXT = {
  interop: 'http://www.w3.org/ns/solid/interop#',
  apods: 'http://activitypods.org/ns/core#',
  type: '@type',
  'interop:accessNecessity': { '@type': '@id' },
  'interop:accessScenario': { '@type': '@id' },
  'interop:authenticatedAs': { '@type': '@id' },
  'interop:hasAccessNeed': { '@type': '@id' },
  'interop:targetStorage': { '@type': '@id' },
  'apods:hasSpecialRights': { '@type': '@id' }
};

const APP_CONTEXT = [
  'https://www.w3.org/ns/solid/oidc-context.jsonld',
  {
    as: 'https://www.w3.org/ns/activitystreams#',
    interop: 'http://www.w3.org/ns/solid/interop#',
    oidc: 'http://www.w3.org/ns/solid/oidc#',
    dc: 'http://purl.org/dc/terms/',
    'interop:hasAccessNeedGroup': { '@type': '@id' },
    'interop:applicationAuthor': { '@type': '@id' },
    'interop:applicationThumbnail': { '@type': '@id' },
    'oidc:client_uri': { '@type': '@id' },
    'oidc:logo_uri': { '@type': '@id' },
    'oidc:tos_uri': { '@type': '@id' },
    'oidc:redirect_uris': { '@type': '@id' },
    'oidc:post_logout_redirect_uris': { '@type': '@id' }
  }
];

const hash = (content: unknown) => createHash('sha256').update(JSON.stringify(content)).digest('hex').slice(0, 12);

const translated = (value: Translatable) =>
  typeof value === 'string'
    ? value
    : Object.entries(value).map(([language, text]) => ({ '@value': text, '@language': language }));

// OIDC expects a single name
const defaultText = (value: Translatable) =>
  typeof value === 'string' ? value : (value.en ?? Object.values(value)[0]);

/**
 * Generate the documents to serve, by path relative to the base URL.
 * Access needs and groups are named after their content, because the Pod provider
 * detects an upgrade when the URIs of the groups change.
 */
export const generateDocuments = (
  manifest: AppManifest,
  baseUrl: string,
  options: {
    /** URIs of the storages, by key of `accessNeeds`. The needs of a storage without URI are left out */
    storages?: Record<string, string>;
  } = {}
) => {
  const url = (path: string) => new URL(path, baseUrl).href;
  const documents: Record<string, object> = {};
  const groupUris = [];

  // The needs without target storage are for the storage of the user
  const sections = Object.entries(normalizeAccessNeeds(manifest.accessNeeds))
    .filter(([key]) => key === USER_STORAGE || options.storages?.[key])
    .map(([key, accessNeeds]) => ({
      accessNeeds,
      targetStorage: key === USER_STORAGE ? undefined : options.storages![key]
    }));

  const groups = sections.flatMap(({ accessNeeds, targetStorage }) =>
    (Object.keys(NECESSITIES) as Necessity[]).map(necessity => ({
      necessity,
      targetStorage,
      needs: accessNeeds[necessity] ?? []
    }))
  );

  for (const { necessity, targetStorage, needs } of groups) {
    if (!needs.length) continue;

    const needUris = needs
      .filter((need): need is ShapeTreeNeed => !isSpecialRight(need))
      // A resource cannot be shared with a storage whose URI is not known
      .filter(need => [need.shareWith ?? []].flat().every(target => target === PUBLIC || options.storages?.[target]))
      .map(need => {
        const accessMode = [need.accessMode].flat().sort();
        const creatorAccessMode = need.creatorAccessMode ? [need.creatorAccessMode].flat().sort() : undefined;
        const preferredScope =
          need.preferredScope ?? (need.singleInstance ? 'interop:SelectedFromRegistry' : 'interop:All');
        const shareWith = need.shareWith
          ? [need.shareWith]
              .flat()
              .map(target => (target === PUBLIC ? 'foaf:Agent' : options.storages![target]))
              .sort()
          : undefined;
        // The URIs of the existing needs must not change
        const path = `access-needs/need-${hash([
          need.shapeTreeUri,
          accessMode,
          necessity,
          preferredScope,
          ...(creatorAccessMode ? [creatorAccessMode] : []),
          ...(need.singleInstance ? [{ singleInstance: true, shareWith }] : [])
        ])}.json`;
        documents[path] = {
          '@context': NEED_CONTEXT,
          '@id': url(path),
          id: url(path),
          type: 'interop:AccessNeed',
          'interop:registeredShapeTree': need.shapeTreeUri,
          'interop:accessMode': toSaiModes(accessMode, preferredScope === 'interop:SelectedFromRegistry'),
          ...(creatorAccessMode && { 'interop:creatorAccessMode': toSaiModes(creatorAccessMode, true) }),
          'interop:accessNecessity': NECESSITIES[necessity],
          'interop:preferredScope': preferredScope,
          ...(need.singleInstance && { 'interop:singleInstance': true }),
          ...(shareWith && { 'interop:shareWith': shareWith })
        };
        return url(path);
      })
      .sort();
    const specialRights = needs.filter(isSpecialRight).sort();

    const relativeNeeds = needUris.map(uri => uri.slice(url('').length));
    const path = `access-needs/group-${hash([necessity, relativeNeeds, specialRights, ...(targetStorage ? [targetStorage] : [])])}.json`;
    documents[path] = {
      '@context': GROUP_CONTEXT,
      '@id': url(path),
      id: url(path),
      type: 'interop:AccessNeedGroup',
      'interop:accessNecessity': NECESSITIES[necessity],
      'interop:accessScenario': 'interop:PersonalAccess',
      'interop:authenticatedAs': 'interop:SocialAgent',
      'interop:hasAccessNeed': needUris,
      'interop:targetStorage': targetStorage,
      'apods:hasSpecialRights': specialRights.length ? specialRights : undefined
    };
    groupUris.push(url(path));
  }

  const clientId = url(CLIENT_DOCUMENT);
  const thumbnail = manifest.thumbnail && url(manifest.thumbnail.replace(/^\//, ''));
  const redirectUris = [url('login')];

  documents[CLIENT_DOCUMENT] = {
    '@context': APP_CONTEXT,
    client_id: clientId,
    id: clientId,
    redirect_uris: redirectUris,
    '@type': ['as:Application', 'interop:Application'],
    'as:name': translated(manifest.name),
    'interop:applicationName': translated(manifest.name),
    'interop:applicationDescription': translated(manifest.description),
    'interop:applicationAuthor': manifest.author,
    'interop:applicationThumbnail': thumbnail,
    'interop:hasAuthorizationCallbackEndpoint': url('login?register_app=true'),
    'interop:hasAccessNeedGroup': groupUris,
    'oidc:client_name': defaultText(manifest.name),
    'oidc:redirect_uris': redirectUris,
    'oidc:post_logout_redirect_uris': [url('login?logout=true')],
    'oidc:client_uri': url(''),
    'oidc:logo_uri': thumbnail,
    'oidc:tos_uri': manifest.tosUri,
    'oidc:scope': 'openid profile offline_access webid',
    'oidc:grant_types': ['refresh_token', 'authorization_code'],
    'oidc:response_types': ['code'],
    'dc:language': manifest.supportedLocales
  };

  return documents;
};

export const serialize = (document: object) => `${JSON.stringify(document, null, 2)}\n`;
