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

// The access modes of the grants giving the requested mode
// acl:Append is used to add triples to a resource, or to add a resource to a container
// acl:Write and acl:Append will be removed once all grants and authorizations use the SAI modes
export const GRANTED_MODES: Record<string, { resource: string[]; container: string[] }> = {
  'acl:Read': { resource: ['acl:Read'], container: ['acl:Read'] },
  'acl:Append': {
    resource: ['acl:Append', 'acl:Update', 'acl:Write'],
    container: ['acl:Append', 'acl:Create', 'acl:Write']
  },
  'acl:Create': {
    resource: ['acl:Create', 'acl:Append', 'acl:Write'],
    container: ['acl:Create', 'acl:Append', 'acl:Write']
  },
  'acl:Update': { resource: ['acl:Update', 'acl:Write'], container: ['acl:Update', 'acl:Write'] },
  'acl:Delete': { resource: ['acl:Delete', 'acl:Write'], container: ['acl:Delete', 'acl:Write'] },
  'acl:Write': { resource: ['acl:Write'], container: ['acl:Write'] },
  'acl:Control': { resource: ['acl:Control'], container: ['acl:Control'] }
};

const WRITE_MODES = ['acl:Create', 'acl:Update', 'acl:Delete'];

export const isModeGranted = (mode: string, grantedModes: string[]) =>
  !!GRANTED_MODES[mode] &&
  [...GRANTED_MODES[mode].resource, ...GRANTED_MODES[mode].container].some(m => grantedModes.includes(m));

// The requested modes which are granted. If acl:Write is not, the SAI modes it covers may be.
export const intersectModes = (requestedModes: string[], grantedModes: string[]) => [
  ...new Set(
    requestedModes.flatMap(mode =>
      isModeGranted(mode, grantedModes)
        ? [mode]
        : mode === 'acl:Write'
          ? WRITE_MODES.filter(m => isModeGranted(m, grantedModes))
          : []
    )
  )
];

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
