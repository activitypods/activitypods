import { createHash, createSign, createVerify } from 'node:crypto';
import { arrayOf, compact, getId } from './jsonld.ts';

const SECURITY_CONTEXT = { sec: 'https://w3id.org/security#' };
// The Pod provider signs again each delivery attempt
const MAX_CLOCK_SKEW = 60 * 60_000;

export interface SignedFetchOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string | Uint8Array<ArrayBuffer>;
  // WebID of the user on behalf of whom the application acts (it must have registered the application)
  onBehalfOf?: string;
}

/**
 * HTTP signature (draft-cavage), as verified by SemApps
 */
export const signedFetch = async (
  url: string,
  { method = 'GET', headers = {}, body, onBehalfOf }: SignedFetchOptions,
  { keyId, privateKeyPem }: { keyId: string; privateKeyPem: string }
) => {
  const { host, pathname, search } = new URL(url);
  const signedHeaders: Record<string, string> = { host, date: new Date().toUTCString() };
  if (body) signedHeaders.digest = `SHA-256=${createHash('sha256').update(body).digest('base64')}`;
  // Must be signed, otherwise the Pod provider rejects it
  if (onBehalfOf) signedHeaders['on-behalf-of'] = onBehalfOf;

  const signatureString = [
    `(request-target): ${method.toLowerCase()} ${pathname}${search}`,
    ...Object.entries(signedHeaders).map(([name, value]) => `${name}: ${value}`)
  ].join('\n');
  const signature = createSign('sha256').update(signatureString).sign(privateKeyPem, 'base64');

  const { host: _, ...otherSignedHeaders } = signedHeaders;
  return fetch(url, {
    method,
    body,
    headers: {
      ...headers,
      ...otherSignedHeaders,
      signature: `keyId="${keyId}",algorithm="rsa-sha256",headers="(request-target) ${Object.keys(signedHeaders).join(' ')}",signature="${signature}"`
    }
  });
};

export interface SignedRequest {
  method: string;
  // Path and query of the request
  path: string;
  headers: Record<string, string | string[] | undefined>;
  body?: Buffer;
}

const header = (headers: SignedRequest['headers'], name: string) => [headers[name]].flat()[0];

const getPublicKeys = async (actorUri: string): Promise<string[]> => {
  const res = await fetch(actorUri, { headers: { Accept: 'application/ld+json' } });
  if (!res.ok) return [];
  const actor = await compact(await res.json(), SECURITY_CONTEXT);
  const keys = await Promise.all(
    arrayOf(actor['sec:publicKey']).map(async key => {
      if (key['sec:publicKeyPem']) return key;
      const keyRes = await fetch(getId(key)!, { headers: { Accept: 'application/ld+json' } });
      return keyRes.ok ? compact(await keyRes.json(), SECURITY_CONTEXT) : undefined;
    })
  );
  return keys.map(key => key?.['sec:publicKeyPem']).filter((pem): pem is string => typeof pem === 'string');
};

/**
 * Returns the actor who signed the request (draft-cavage), or throws an error
 */
export const verifySignature = async ({ method, path, headers, body }: SignedRequest): Promise<string> => {
  const params = Object.fromEntries(
    [...(header(headers, 'signature') ?? '').matchAll(/(\w+)="([^"]*)"/g)].map(([, key, value]) => [key, value])
  );
  if (!params.keyId || !params.signature) throw new Error('No signature');
  const signedHeaders = (params.headers ?? 'date').toLowerCase().split(' ');

  for (const required of ['(request-target)', 'host', 'date', ...(body?.length ? ['digest'] : [])]) {
    if (!signedHeaders.includes(required)) throw new Error(`The ${required} header must be signed`);
  }
  const date = new Date(header(headers, 'date') ?? '').getTime();
  if (!(Math.abs(Date.now() - date) < MAX_CLOCK_SKEW)) throw new Error('Invalid date');
  if (body?.length) {
    const digest = `SHA-256=${createHash('sha256').update(body).digest('base64')}`;
    if (header(headers, 'digest') !== digest) throw new Error('Invalid digest');
  }

  const signatureString = signedHeaders
    .map(name => {
      if (name === '(request-target)') return `(request-target): ${method.toLowerCase()} ${path}`;
      // As SemApps, behind a proxy
      if (name === 'host') return `host: ${header(headers, 'x-forwarded-host') ?? header(headers, 'host')}`;
      return `${name}: ${header(headers, name)}`;
    })
    .join('\n');

  const [actorUri] = params.keyId.split('#');
  const publicKeys = await getPublicKeys(actorUri);
  const isValid = publicKeys.some(pem => {
    try {
      return createVerify('sha256').update(signatureString).verify(pem, params.signature, 'base64');
    } catch {
      return false;
    }
  });
  if (!isValid) throw new Error('Invalid signature');
  return actorUri;
};
