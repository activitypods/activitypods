import jsonld from 'jsonld';
import type { RemoteDocument } from 'jsonld/jsonld-spec.js';

export type JsonContext = string | Record<string, any> | (string | Record<string, any>)[];

export const DEFAULT_CONTEXT: JsonContext = [
  'https://www.w3.org/ns/activitystreams',
  { ldp: 'http://www.w3.org/ns/ldp#' }
];

export const arrayOf = (value: any) => [value ?? []].flat();

export const isURI = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-z][a-z0-9+.-]*:\/\//i.test(value);

export const getId = (value: any): string | undefined =>
  typeof value === 'string' ? value : (value?.['@id'] ?? value?.id);

const contextCache = new Map<string, Promise<RemoteDocument>>();

// Remote contexts are loaded once
const documentLoader = (url: string): Promise<RemoteDocument> => {
  if (!contextCache.has(url)) {
    const promise = fetch(url, { headers: { Accept: 'application/ld+json, application/json' } }).then(async res => {
      if (!res.ok) throw new Error(`Could not load JSON-LD context ${url} (${res.status})`);
      return { contextUrl: undefined, documentUrl: url, document: await res.json() };
    });
    promise.catch(() => contextCache.delete(url));
    contextCache.set(url, promise);
  }
  return contextCache.get(url)!;
};

// To read known properties, whatever the context of the document
export const compact = async (json: Record<string, any>, jsonContext: JsonContext) =>
  (await jsonld.compact(json, jsonContext as any, { documentLoader })) as Record<string, any>;

// The terms of the given context take precedence over those of the document
export const compactJson = async (json: Record<string, any>, jsonContext: JsonContext) => {
  const context = [...arrayOf(json['@context']), ...arrayOf(jsonContext)];
  return (await jsonld.compact(json, context as any, { documentLoader })) as Record<string, any>;
};

export const expandTypes = async (types: string[], jsonContext: JsonContext): Promise<string[]> => {
  if (types.every(isURI)) return types;
  const [expanded] = await jsonld.expand({ '@context': jsonContext, '@type': types } as any, { documentLoader });
  return arrayOf(expanded?.['@type']);
};

export const expandPredicate = async (predicate: string, jsonContext: JsonContext): Promise<string> => {
  if (isURI(predicate)) return predicate;
  const [expanded] = await jsonld.expand({ '@context': jsonContext, [predicate]: { '@id': 'urn:x' } } as any, {
    documentLoader
  });
  const [expandedPredicate] = Object.keys(expanded ?? {});
  if (!isURI(expandedPredicate)) throw new Error(`Could not expand ${predicate} with the JSON-LD context`);
  return expandedPredicate;
};

export const expandJson = async (json: Record<string, any>) =>
  (await jsonld.expand(json, { documentLoader }))[0] as Record<string, any> | undefined;
