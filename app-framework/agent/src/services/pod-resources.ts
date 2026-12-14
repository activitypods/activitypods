import { Errors, type ServiceSchema } from 'moleculer';
import type { Quad, Term } from '@rdfjs/types';
import { compactJson, DEFAULT_CONTEXT } from '../jsonld.ts';

const XSD_STRING = 'http://www.w3.org/2001/XMLSchema#string';

const termToString = (term: Term): string => {
  switch (term.termType) {
    case 'NamedNode':
      return `<${term.value}>`;
    case 'BlankNode':
      return `_:${term.value}`;
    case 'Literal': {
      const value = JSON.stringify(term.value);
      if (term.language) return `${value}@${term.language}`;
      return term.datatype.value === XSD_STRING ? value : `${value}^^<${term.datatype.value}>`;
    }
    default:
      throw new Error(`Terms of type ${term.termType} cannot be patched`);
  }
};

const dataBlock = (operation: string, quads: Quad[]) =>
  `${operation} DATA { ${quads.map(q => `${termToString(q.subject)} ${termToString(q.predicate)} ${termToString(q.object)} .`).join(' ')} }`;

export const sparqlUpdate = (triplesToAdd: Quad[] = [], triplesToRemove: Quad[] = []) =>
  [
    ...(triplesToRemove.length > 0 ? [dataBlock('DELETE', triplesToRemove)] : []),
    ...(triplesToAdd.length > 0 ? [dataBlock('INSERT', triplesToAdd)] : [])
  ].join(';\n');

// LDP resources of the Pods, read and written in the name of the agent or on behalf of a user
const PodResourcesService: ServiceSchema = {
  name: 'pod-resources',
  settings: {
    // Added to the resources without context, and used to compact the fetched ones
    jsonContext: DEFAULT_CONTEXT
  },
  dependencies: ['agent'],
  methods: {
    async request(ctx, params: Record<string, any>) {
      const res: any = await ctx.call('agent.fetch', params);
      if (!res.ok) {
        throw new Errors.MoleculerError(
          `Could not ${params.method ?? 'GET'} ${params.url} (${res.status})`,
          res.status,
          'POD_REQUEST_FAILED'
        );
      }
      return res;
    },
    withContext(resource: Record<string, any>, jsonContext?: any) {
      return resource['@context'] ? resource : { '@context': jsonContext ?? this.settings.jsonContext, ...resource };
    }
  },
  actions: {
    async get(ctx) {
      const { resourceUri, jsonContext, webId } = ctx.params;
      const { body } = await this.request(ctx, {
        url: resourceUri,
        headers: { Accept: 'application/ld+json' },
        webId
      });
      return compactJson(body, jsonContext ?? this.settings.jsonContext);
    },
    async list(ctx) {
      const { containerUri, ...rest } = ctx.params;
      return this.actions.get({ resourceUri: containerUri, ...rest }, { parentCtx: ctx });
    },
    // Returns the URI of the created resource
    async post(ctx) {
      const { containerUri, resource, jsonContext, webId } = ctx.params;
      const { headers } = await this.request(ctx, {
        url: containerUri,
        method: 'POST',
        headers: { 'Content-Type': 'application/ld+json' },
        body: this.withContext(resource, jsonContext),
        webId
      });
      return headers.location;
    },
    async put(ctx) {
      const { resource, jsonContext, webId } = ctx.params;
      await this.request(ctx, {
        url: resource.id ?? resource['@id'],
        method: 'PUT',
        headers: { 'Content-Type': 'application/ld+json' },
        body: this.withContext(resource, jsonContext),
        webId
      });
    },
    // The triples are RDF/JS quads
    async patch(ctx) {
      const { resourceUri, triplesToAdd, triplesToRemove, webId } = ctx.params;
      const body = sparqlUpdate(triplesToAdd, triplesToRemove);
      if (!body) return;
      await this.request(ctx, {
        url: resourceUri,
        method: 'PATCH',
        headers: { 'Content-Type': 'application/sparql-update' },
        body,
        webId
      });
    },
    async delete(ctx) {
      const { resourceUri, webId } = ctx.params;
      await this.request(ctx, { url: resourceUri, method: 'DELETE', webId });
    }
  }
};

export default PodResourcesService;
