import { arrayOf, compactJson, fetchJson, resolveAuthAgent } from './utils';
import { getAppGrants } from './grants';
import { AuthSession, JsonContext, ResourceConfig } from './types';

export type AccessNeed = {
  id: string;
  /** The group of the need, given to the authorization agent to ask for it */
  accessNeedGroup: string;
  necessity: 'required' | 'optional';
  shapeTreeUri?: string;
  accessModes: string[];
  /** The user chooses a single resource */
  singleInstance: boolean;
  /** Who the chosen resource is shared with by the authorization agent: `foaf:Agent` or storage URIs */
  shareWith: string[];
  /** The storage the need applies to, if it is not the Pod of the user (e.g. a group) */
  targetStorage?: string;
};

const CONTEXT: JsonContext = {
  interop: 'http://www.w3.org/ns/solid/interop#',
  foaf: 'http://xmlns.com/foaf/0.1/'
};

const fetchDocument = async (uri: string) => {
  const { json } = await fetchJson(uri, { headers: { Accept: 'application/ld+json' } });
  return compactJson(json, CONTEXT);
};

const loadAccessNeeds = async (clientId: string): Promise<AccessNeed[]> => {
  const app = await fetchDocument(clientId);
  const groups = await Promise.all(arrayOf<string>(app['interop:hasAccessNeedGroup']).map(fetchDocument));
  const needs = await Promise.all(
    groups.map(async group => {
      const necessity: AccessNeed['necessity'] = `${group['interop:accessNecessity']}`.endsWith('AccessOptional')
        ? 'optional'
        : 'required';
      return Promise.all(
        arrayOf<string>(group['interop:hasAccessNeed']).map(async uri => {
          const need = await fetchDocument(uri);
          return {
            id: uri,
            accessNeedGroup: group.id || group['@id'],
            necessity,
            shapeTreeUri: need['interop:registeredShapeTree'],
            accessModes: arrayOf<string>(need['interop:accessMode']),
            singleInstance: `${need['interop:singleInstance']}` === 'true',
            shareWith: arrayOf<string>(need['interop:shareWith']),
            targetStorage: group['interop:targetStorage']
          };
        })
      );
    })
  );
  return needs.flat();
};

const accessNeedsCache = new Map<string, Promise<AccessNeed[]>>();

/** The access needs declared by an app, read from its client ID document */
export const getAccessNeeds = (clientId: string) => {
  if (!accessNeedsCache.has(clientId)) {
    const needs = loadAccessNeeds(clientId);
    needs.catch(() => accessNeedsCache.delete(clientId));
    accessNeedsCache.set(clientId, needs);
  }
  return accessNeedsCache.get(clientId)!;
};

/** The need of the app for a resource in the Pod of the user. Only resources with a shape tree can be matched */
export const findAccessNeed = async (clientId: string, resourceConfig: ResourceConfig) => {
  if (!resourceConfig.shapeTreeUri) return undefined;
  const needs = (await getAccessNeeds(clientId)).filter(
    need => need.shapeTreeUri === resourceConfig.shapeTreeUri && !need.targetStorage
  );
  return needs.find(need => need.necessity === 'optional') ?? needs[0];
};

/** The grants given to the app for a need, by the logged-in user */
export const getGrantsForNeed = async (need: AccessNeed, session: AuthSession) =>
  (await getAppGrants(session)).filter(
    grant => grant['interop:satisfiesAccessNeed'] === need.id && grant['interop:dataOwner'] === session.webId
  );

/**
 * Send the user to their authorization agent, to grant an optional group of access needs.
 * The app is reloaded once they come back.
 */
// The pages of the Pod provider are next to its authorization endpoint
const getAuthAgentPage = async (path: string, session: AuthSession) => {
  const { authAgent } = await resolveAuthAgent(session.webId, session.token);
  return new URL(path, authAgent['interop:hasAuthorizationRedirectEndpoint']);
};

/**
 * Send the user to the join screen of their authorization agent, where they choose the profile shared with the group.
 * They come back through the authorization endpoint, which gives the app access to the data of the group.
 */
export const redirectToJoinScreen = async (clientId: string, groupWebId: string, session: AuthSession) => {
  const url = await getAuthAgentPage('join', session);
  url.searchParams.set('group', groupWebId);
  url.searchParams.set('client_id', clientId);
  window.location.href = url.toString();
};

/** The page of a group on the Pod provider of the user, e.g. to leave it */
export const getGroupPageUrl = async (groupWebId: string, session: AuthSession) =>
  (await getAuthAgentPage(`network/${encodeURIComponent(groupWebId)}`, session)).toString();

export const redirectToAccessRequest = async (clientId: string, accessNeedGroup: string, session: AuthSession) => {
  const { authAgent } = await resolveAuthAgent(session.webId, session.token);
  const url = new URL(authAgent['interop:hasAuthorizationRedirectEndpoint']);
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('accessNeedGroup', accessNeedGroup);
  window.location.href = url.toString();
};
