import { arrayOf } from '@semapps/ldp';

// Return true if all elements of a1 can be found on a2. Order does not matter.
const arraysEqual = (a1: any, a2: any) =>
  arrayOf(a1).length === arrayOf(a2).length && arrayOf(a1).every(i => arrayOf(a2).includes(i));

const matchTemplateObj = (obj: any, template: any) => {
  if (typeof template !== 'object' && !Array.isArray(template)) {
    return obj === template;
  }

  const templateKeys = Object.keys(template);

  // Iterate through template object.
  for (const templateKey of templateKeys) {
    // Recurse, if the template property is an object or array.
    if (typeof template[templateKey] === 'object' || Array.isArray(template[templateKey])) {
      if (!matchTemplateObj(obj?.[templateKey], template[templateKey])) return false;
    } else if (template[templateKey] !== obj?.[templateKey]) {
      // If template property does not match object's property, return false;
      return false;
    }
  }

  return true;
};

/**
 * Validate that
 * - The activity has a capability with an ActivityGrant that matches the templateActivity.
 * - The activity matches the ActivityGrant.
 *
 * Matching means that the object needs to have all fields the template has as well, i.e. is a superset.
 */
const hasActivityGrant = (capabilityPresentation: any, templateActivity: any) => {
  const vcs = arrayOf(capabilityPresentation?.verifiableCredential);
  if (vcs.length === 0) return false;

  const lastCredentialSubject = vcs[vcs.length - 1].credentialSubject;
  if (!lastCredentialSubject || !lastCredentialSubject.hasActivityGrant) return false;

  // Check if one of the grants matches template activity and the provided activity.
  const grants = arrayOf(lastCredentialSubject.hasActivityGrant);
  return grants.some(grant => {
    if (!arrayOf(grant.type).includes('ActivityGrant')) return false;

    // Check if all fields in the templateActivity are included in the grant too.
    const grantMatchesTemplate = matchTemplateObj(grant.activity, templateActivity);
    if (!grantMatchesTemplate) return false;

    // Check if all fields in the grant are included in the activity too.
    // @ts-expect-error TS(2304): Cannot find name 'activity'.
    const activityMatchesGrant = matchTemplateObj(activity, grant.activity);
    return activityMatchesGrant;
  });
};

/**
 * Return a copy of the given vcard:hasGeo coordinates, randomly shifted by up to `radius` meters
 * (uniform distribution within the disc), so that the exact location cannot be inferred.
 */
const fuzzGeo = (geo: any, radius: number) => {
  const latitude = parseFloat(geo['vcard:latitude']);
  const longitude = parseFloat(geo['vcard:longitude']);

  const distance = radius * Math.sqrt(Math.random());
  const angle = 2 * Math.PI * Math.random();

  const metersPerDegreeLat = 111320;
  const metersPerDegreeLng = metersPerDegreeLat * Math.cos((latitude * Math.PI) / 180);

  return {
    'vcard:latitude': Number((latitude + (distance * Math.cos(angle)) / metersPerDegreeLat).toFixed(5)),
    'vcard:longitude': Number((longitude + (distance * Math.sin(angle)) / metersPerDegreeLng).toFixed(5))
  };
};

/**
 * Return the approximate distance in meters between two vcard:hasGeo coordinates
 */
const geoDistance = (geo1: any, geo2: any) => {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const lat1 = toRad(parseFloat(geo1['vcard:latitude']));
  const lat2 = toRad(parseFloat(geo2['vcard:latitude']));
  const deltaLng = toRad(parseFloat(geo2['vcard:longitude']) - parseFloat(geo1['vcard:longitude']));
  const a = Math.sin((lat2 - lat1) / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(a));
};

// Data may be shared with everyone or with any authenticated agent. These are WebACL agent classes, not agents.
const PUBLIC_GRANTEES: Record<string, 'anon' | 'anyUser'> = {
  'http://xmlns.com/foaf/0.1/Agent': 'anon',
  'http://www.w3.org/ns/auth/acl#AuthenticatedAgent': 'anyUser'
};

const expandPublicGrantee = (grantee: string) =>
  grantee === 'foaf:Agent'
    ? 'http://xmlns.com/foaf/0.1/Agent'
    : grantee === 'acl:AuthenticatedAgent'
      ? 'http://www.w3.org/ns/auth/acl#AuthenticatedAgent'
      : grantee;

// Returns the key used by the WebACL services, or undefined if the grantee is an agent
const getPublicAgentClass = (grantee: string) => PUBLIC_GRANTEES[expandPublicGrantee(grantee)];

// The predicates linking a WebID to the agent registrations of these grantees (proposed extension of SAI)
const PUBLIC_REGISTRATION_PREDICATES = {
  anon: 'http://www.w3.org/ns/solid/interop#hasPublicAgentRegistration',
  anyUser: 'http://www.w3.org/ns/solid/interop#hasConnectedAgentRegistration'
};

export {
  arraysEqual,
  hasActivityGrant,
  fuzzGeo,
  geoDistance,
  expandPublicGrantee,
  getPublicAgentClass,
  PUBLIC_REGISTRATION_PREDICATES
};

export const SAI_MODES = ['acl:Read', 'acl:Create', 'acl:Update', 'acl:Delete', 'acl:Control'];

// SAI modes are exclusive. acl:Write and acl:Append, still requested by older apps, cover several of them.
export const toSaiModes = (modes: string | string[] | undefined, scope: 'type' | 'resource'): string[] => [
  ...new Set(
    arrayOf(modes).flatMap(mode => {
      if (mode === 'acl:Write')
        return scope === 'type' ? ['acl:Create', 'acl:Update', 'acl:Delete'] : ['acl:Update', 'acl:Delete'];
      if (mode === 'acl:Append') return scope === 'type' ? ['acl:Create'] : ['acl:Update'];
      return [mode];
    })
  )
];

export const getModesScope = (scope: string | undefined): 'type' | 'resource' =>
  scope === 'interop:SelectedFromRegistry' || scope === 'http://www.w3.org/ns/solid/interop#SelectedFromRegistry'
    ? 'resource'
    : 'type';

// Grants received from servers which still use acl:Write and acl:Append
export const getGrantModes = (grant: any) => ({
  modes: toSaiModes(grant['interop:accessMode'], getModesScope(grant['interop:scopeOfGrant'])),
  creatorModes: toSaiModes(grant['interop:creatorAccessMode'], 'resource')
});

export const isModeGranted = (mode: string, grantedModes: string[]) => grantedModes.includes(mode);

export const intersectModes = (requestedModes: string[], grantedModes: string[]) =>
  requestedModes.filter(mode => grantedModes.includes(mode));

// Run the calls with the same key one after the other. Returns the function releasing the lock.
export const createLock = () => {
  const locks = new Map<string, Promise<void>>();
  return async (key: string) => {
    const previous = locks.get(key) || Promise.resolve();
    let release: () => void;
    const released = new Promise<void>(resolve => (release = resolve));
    const current = previous.then(() => released);
    locks.set(key, current);
    await previous;
    return () => {
      release();
      if (locks.get(key) === current) locks.delete(key);
    };
  };
};
