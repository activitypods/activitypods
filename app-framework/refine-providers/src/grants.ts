import LinkHeader from 'http-link-header';
import {
  arrayOf,
  fetchGrant,
  fetchJson,
  fetchStorage,
  fetchWithSession,
  getPublicGrants,
  getTypesFromShapeTree,
  isScope,
  resolveAuthAgent
} from './utils';
import { subscribeToTopic } from './notifications';
import { AuthSession, ResourceConfig, UnwatchFn } from './types';

export type SharedSource = { dataOwner: string } & ({ containerUri: string } | { resourceUris: string[] });

// In case the notifications of the AppRegistration are not received
const APP_GRANTS_TTL = 5 * 60_000;

const appRegistrationUris = new Map<string, Promise<string | undefined>>();
const appGrantsCache = new Map<string, { grants: Promise<Record<string, any>[]>; loadedAt: number }>();
const appRegistrationWatchers = new Map<string, Promise<UnwatchFn | undefined>>();
const listeners = new Set<(webId: string) => void>();
const groupRightsCache = new Map<string, Promise<GroupMembership>>();

const getAppRegistrationUri = (session: AuthSession) => {
  if (!appRegistrationUris.has(session.webId)) {
    appRegistrationUris.set(
      session.webId,
      resolveAuthAgent(session.webId, session.token).then(
        ({ appRegistrationUri }) => appRegistrationUri,
        () => undefined
      )
    );
  }
  return appRegistrationUris.get(session.webId)!;
};

// A single subscription per user: the AppRegistration is updated whenever its grants change
const watchAppRegistration = (session: AuthSession, appRegistrationUri: string) => {
  if (appRegistrationWatchers.has(session.webId) || typeof WebSocket === 'undefined') return;
  appRegistrationWatchers.set(
    session.webId,
    subscribeToTopic(
      appRegistrationUri,
      session,
      () => invalidateAppGrants(session.webId),
      () => invalidateAppGrants(session.webId)
    ).catch(e => {
      console.warn(`Could not watch ${appRegistrationUri}`, e);
      appRegistrationWatchers.delete(session.webId);
      return undefined;
    })
  );
};

const loadAppGrants = async (session: AuthSession) => {
  const appRegistrationUri = await getAppRegistrationUri(session);
  if (!appRegistrationUri) return [];
  watchAppRegistration(session, appRegistrationUri);

  const { json: appRegistration } = await fetchJson(appRegistrationUri, {}, session.token);
  const grants = await Promise.all(
    arrayOf<string>(appRegistration['interop:hasAccessGrant']).map(uri => fetchGrant(uri, session))
  );
  return grants.filter(grant => !!grant) as Record<string, any>[];
};

/**
 * The access grants of the app, given by the logged-in user, including the data shared with them.
 * Kept in memory, and reloaded when the AppRegistration changes.
 */
export const getAppGrants = (session: AuthSession): Promise<Record<string, any>[]> => {
  const cached = appGrantsCache.get(session.webId);
  if (cached && Date.now() - cached.loadedAt < APP_GRANTS_TTL) return cached.grants;

  const grants = loadAppGrants(session);
  appGrantsCache.set(session.webId, { grants, loadedAt: Date.now() });
  grants.catch(() => appGrantsCache.delete(session.webId));
  return grants;
};

/** Reload the grants on next use, for the given user or for everyone */
export const invalidateAppGrants = (webId?: string) => {
  const webIds = webId ? [webId] : [...appGrantsCache.keys()];
  webIds.forEach(id => appGrantsCache.delete(id));
  // The roles usually change with the grants
  for (const key of groupRightsCache.keys()) if (!webId || key.startsWith(`${webId}|`)) groupRightsCache.delete(key);
  webIds.forEach(notifyAccessChange);
};

/** Tell the listeners that the rights of a user may have changed (e.g. public grants) */
export const notifyAccessChange = (webId: string) => listeners.forEach(listener => listener(webId));

/** Called when the grants of a user may have changed. Returns a function to stop listening */
export const onAppGrantsChange = (listener: (webId: string) => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** Forget everything about the user (on logout) */
export const clearAppGrants = async (webId: string) => {
  appGrantsCache.delete(webId);
  for (const key of groupRightsCache.keys()) if (key.startsWith(`${webId}|`)) groupRightsCache.delete(key);
  appRegistrationUris.delete(webId);
  const unwatch = await appRegistrationWatchers.get(webId);
  appRegistrationWatchers.delete(webId);
  unwatch?.();
};

/** Find the data of other users shared with the app through its access grants, matching the given resource */
export const discoverSharedSources = async (
  resourceConfig: ResourceConfig,
  wantedTypes: string[],
  session: AuthSession
): Promise<SharedSource[]> => {
  const sources: SharedSource[] = [];
  for (const grant of await getAppGrants(session)) {
    if (grant['interop:dataOwner'] === session.webId) continue;

    const shapeTreeUri = grant['interop:registeredShapeTree'];
    const matches = resourceConfig.shapeTreeUri
      ? shapeTreeUri === resourceConfig.shapeTreeUri
      : !!shapeTreeUri && (await getTypesFromShapeTree(shapeTreeUri)).some(type => wantedTypes.includes(type));
    if (!matches) continue;

    if (isScope(grant, 'AllFromRegistry')) {
      sources.push({ dataOwner: grant['interop:dataOwner'], containerUri: grant['interop:hasDataRegistration'] });
    } else {
      sources.push({
        dataOwner: grant['interop:dataOwner'],
        resourceUris: arrayOf<string>(grant['interop:hasDataInstance'])
      });
    }
  }
  return sources;
};

// Filled by the data provider, to avoid fetching a resource to know its data registration and creator
const dataRegistrations = new Map<string, string>();
const creators = new Map<string, string | null>();

export const rememberDataRegistration = (resourceUri: string, dataRegistrationUri?: string) => {
  if (dataRegistrationUri) dataRegistrations.set(resourceUri, dataRegistrationUri);
};

export const getDataRegistrationFromHeaders = (headers: Headers) =>
  LinkHeader.parse(headers.get('Link') || '').rel('http://www.w3.org/ns/solid/interop#hasDataRegistration')[0]?.uri;

const getCreator = (resource: Record<string, any>): string | undefined => {
  const [creator] = arrayOf<any>(resource['dc:creator'] ?? resource['http://purl.org/dc/terms/creator']);
  return typeof creator === 'string' ? creator : creator?.['@id'] || creator?.id;
};

/** Remember the creator of a resource (`dc:creator`, set by the Pod), on which the rights may depend */
export const rememberCreator = (resourceUri: string, resource: Record<string, any>) => {
  const creator = getCreator(resource);
  if (creator) creators.set(resourceUri, creator);
};

const loadResource = async (resourceUri: string, session: AuthSession) => {
  const { json, headers } = await fetchWithSession(resourceUri, {}, session);
  rememberDataRegistration(resourceUri, getDataRegistrationFromHeaders(headers));
  creators.set(resourceUri, getCreator(json || {}) ?? null);
};

// acl:Write and acl:Append are still given by older grants
const GRANTED_MODES: Record<string, string[]> = {
  Read: ['Read'],
  Create: ['Create', 'Append', 'Write'],
  Update: ['Update', 'Write'],
  Delete: ['Delete', 'Write']
};

const hasAccessMode = (grant: Record<string, any>, mode: string, predicate = 'interop:accessMode') =>
  arrayOf<string>(grant[predicate]).some(m =>
    GRANTED_MODES[mode].some(granted => m === `acl:${granted}` || m === `http://www.w3.org/ns/auth/acl#${granted}`)
  );

// The grants of the app, and those given to everyone or to all connected users on the storages
const getGrants = async (session: AuthSession | undefined, storageUris: string[]) => {
  const publicGrants = await Promise.all(
    storageUris.map(async storageUri =>
      getPublicGrants(storageUri, await fetchStorage(storageUri, session), session).catch(() => [])
    )
  );
  return [...(session ? await getAppGrants(session) : []), ...publicGrants.flat()];
};

const canModifyResource = async (
  mode: 'Update' | 'Delete',
  resourceUri: string,
  session?: AuthSession,
  storageUris: string[] = []
): Promise<boolean> => {
  if (!session) return false;
  if (!dataRegistrations.has(resourceUri)) await loadResource(resourceUri, session);
  const dataRegistrationUri = dataRegistrations.get(resourceUri);

  const grants = (await getGrants(session, storageUris)).filter(grant =>
    isScope(grant, 'AllFromRegistry')
      ? !!dataRegistrationUri && grant['interop:hasDataRegistration'] === dataRegistrationUri
      : arrayOf<string>(grant['interop:hasDataInstance']).includes(resourceUri)
  );
  if (grants.some(grant => hasAccessMode(grant, mode))) return true;
  if (!grants.some(grant => hasAccessMode(grant, mode, 'interop:creatorAccessMode'))) return false;

  if (!creators.has(resourceUri)) await loadResource(resourceUri, session);
  return creators.get(resourceUri) === session.webId;
};

/**
 * Whether the app may modify a resource on behalf of the logged-in user. The Pod only allows the app what
 * both the user and the app's access grants allow, and the grants are derived from the user's own rights.
 * The creator access modes of the grants apply if the user created the resource.
 * Pass the storages which may have public grants on the resource.
 */
export const canWriteResource = (resourceUri: string, session?: AuthSession, storageUris: string[] = []) =>
  canModifyResource('Update', resourceUri, session, storageUris);

/** Whether the app may delete a resource on behalf of the logged-in user (see `canWriteResource`) */
export const canDeleteResource = (resourceUri: string, session?: AuthSession, storageUris: string[] = []) =>
  canModifyResource('Delete', resourceUri, session, storageUris);

/** Whether the app may create resources in a container on behalf of the logged-in user (see `canWriteResource`) */
export const canWriteContainer = async (
  containerUri: string,
  session?: AuthSession,
  storageUris: string[] = []
): Promise<boolean> => {
  if (!session) return false;
  return (await getGrants(session, storageUris)).some(
    grant =>
      hasAccessMode(grant, 'Create') &&
      isScope(grant, 'AllFromRegistry') &&
      grant['interop:hasDataRegistration'] === containerUri
  );
};

/**
 * Whether the app may read all or some of the resources of a container, on behalf of the logged-in user
 * or, without session, of anyone. Pass the storages which may have public grants on the container.
 */
export const canReadContainer = async (
  containerUri: string,
  session?: AuthSession,
  storageUris: string[] = []
): Promise<boolean> =>
  (await getGrants(session, storageUris)).some(
    grant => hasAccessMode(grant, 'Read') && grant['interop:hasDataRegistration'] === containerUri
  );

// The owner of the data, or a grantee allowed to delegate it, may change who can access it
const canShare = (grant: Record<string, any>, session: AuthSession) =>
  grant['interop:dataOwner'] === session.webId || `${grant['interop:delegationAllowed']}` === 'true';

/** Whether the logged-in user may manage the access to a resource (see `canWriteResource`) */
export const canShareResource = async (resourceUri: string, session?: AuthSession): Promise<boolean> => {
  if (!session) return false;
  if (!dataRegistrations.has(resourceUri)) await loadResource(resourceUri, session);
  const dataRegistrationUri = dataRegistrations.get(resourceUri);

  return (await getAppGrants(session)).some(
    grant =>
      canShare(grant, session) &&
      (isScope(grant, 'AllFromRegistry')
        ? !!dataRegistrationUri && grant['interop:hasDataRegistration'] === dataRegistrationUri
        : arrayOf<string>(grant['interop:hasDataInstance']).includes(resourceUri))
  );
};

/** Whether the logged-in user may manage the access to all the resources of a container */
export const canShareContainer = async (containerUri: string, session?: AuthSession): Promise<boolean> => {
  if (!session) return false;
  return (await getAppGrants(session)).some(
    grant =>
      canShare(grant, session) &&
      isScope(grant, 'AllFromRegistry') &&
      grant['interop:hasDataRegistration'] === containerUri
  );
};

export type GroupMembership = {
  joinPolicy: 'interop:OpenJoin' | 'interop:ModeratedJoin' | 'interop:InviteOnly';
  roles: { id: string; label?: string }[];
  specialRights: string[];
  /** The pending Join activity of the user */
  joinRequest?: string;
  /** The pending Invite activity of the group */
  invitation?: string;
};

/** The roles, special rights and join status of the logged-in user in a group of an ActivityPods Pod provider */
export const getGroupMembership = (groupWebId: string, session: AuthSession): Promise<GroupMembership> => {
  const key = `${session.webId}|${groupWebId}`;
  if (!groupRightsCache.has(key)) {
    const membership = (async () => {
      const group = await fetchStorage(groupWebId, session);
      const joinPolicy = group['interop:joinPolicy'] || 'interop:InviteOnly';
      const username = group['foaf:nick'] || group.preferredUsername;
      if (!username) return { joinPolicy, roles: [], specialRights: [] };
      const endpoint = new URL(`/.account/${username}/me`, new URL(groupWebId).origin).toString();
      const { json } = await fetchWithSession(endpoint, { headers: { Accept: 'application/json' } }, session);
      return {
        joinPolicy,
        roles: arrayOf<any>(json?.roles),
        specialRights: arrayOf<string>(json?.specialRights),
        joinRequest: json?.joinRequest,
        invitation: json?.invitation
      };
    })();
    membership.catch(() => groupRightsCache.delete(key));
    groupRightsCache.set(key, membership);
  }
  return groupRightsCache.get(key)!;
};

/** Read the membership again on next call, e.g. after a Join activity */
export const forgetGroupMembership = (groupWebId: string, session: AuthSession) =>
  groupRightsCache.delete(`${session.webId}|${groupWebId}`);

/** The special rights of the logged-in user in a group (e.g. `interop:ManageAccess`) */
export const getGroupSpecialRights = (groupWebId: string, session: AuthSession): Promise<string[]> =>
  getGroupMembership(groupWebId, session).then(
    ({ specialRights }) => specialRights,
    () => []
  );
