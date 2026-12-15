import { Errors, type ServiceSchema } from 'moleculer';
import rdf from '@rdfjs/data-model';
import { arrayOf, compact, DEFAULT_CONTEXT, expandJson, expandPredicate, getId } from '../jsonld.ts';

const AS = 'https://www.w3.org/ns/activitystreams#';
const SEMAPPS = 'http://semapps.org/ns/core#';

const COLLECTION_CONTEXT = { as: AS };

// ActivityStreams collections of the Pods, attached to resources with a predicate
const PodCollectionsService: ServiceSchema = {
  name: 'pod-collections',
  dependencies: ['pod-resources', 'pod-containers'],
  methods: {
    async getAttachedCollection(ctx, resourceUri: string, attachPredicate: string, webId?: string) {
      return this.getAttachedFromResource(await ctx.call('pod-resources.get', { resourceUri, webId }), attachPredicate);
    },
    async getAttachedFromResource(resource: Record<string, any>, attachPredicate: string) {
      const expanded = await expandJson(resource);
      return getId(expanded?.[attachPredicate]?.[0]) ?? null;
    }
  },
  actions: {
    async getItems(ctx) {
      const { collectionUri, webId } = ctx.params;
      const collection = await compact(
        await ctx.call('pod-resources.get', { resourceUri: collectionUri, webId }),
        COLLECTION_CONTEXT
      );
      return arrayOf(collection['as:items'] ?? collection['as:orderedItems']).map(getId);
    },
    async getAttached(ctx) {
      const { resourceUri, attachPredicate, jsonContext = DEFAULT_CONTEXT, webId } = ctx.params;
      return this.getAttachedCollection(ctx, resourceUri, await expandPredicate(attachPredicate, jsonContext), webId);
    },
    // Same as getAttached, from a resource already fetched
    async getAttachedFromResource(ctx) {
      const { resource, attachPredicate, jsonContext = DEFAULT_CONTEXT } = ctx.params;
      return this.getAttachedFromResource(
        resource['@context'] ? resource : { '@context': jsonContext, ...resource },
        await expandPredicate(attachPredicate, jsonContext)
      );
    },
    // The collection is created in containerUri or, by default, in the container of collections of the type index
    async createAndAttach(ctx) {
      const { resourceUri, attachPredicate, collectionOptions = {}, jsonContext = DEFAULT_CONTEXT, webId } = ctx.params;
      const { ordered, summary, itemsPerPage, dereferenceItems, sortPredicate, sortOrder } = collectionOptions;
      const predicate = await expandPredicate(attachPredicate, jsonContext);

      // Another app may have attached the same kind of collection
      const existing = await this.getAttachedCollection(ctx, resourceUri, predicate, webId);
      if (existing) return existing;

      const containerUri =
        ctx.params.containerUri ??
        (await ctx.call('pod-containers.getByType', {
          type: `${AS}${ordered ? 'OrderedCollection' : 'Collection'}`,
          podWebId: ctx.params.podWebId ?? webId
        }));
      if (!containerUri)
        throw new Errors.MoleculerClientError('No container found for the collections', 400, 'NO_CONTAINER');

      const collectionUri: string = await ctx.call('pod-resources.post', {
        containerUri,
        resource: {
          '@context': [...arrayOf(jsonContext), { semapps: SEMAPPS }],
          type: ordered ? ['Collection', 'OrderedCollection'] : 'Collection',
          summary,
          'semapps:itemsPerPage': itemsPerPage,
          'semapps:dereferenceItems': dereferenceItems,
          'semapps:sortPredicate': ordered ? sortPredicate : undefined,
          'semapps:sortOrder': ordered ? sortOrder : undefined
        },
        webId
      });

      await ctx.call('pod-resources.patch', {
        resourceUri,
        triplesToAdd: [rdf.quad(rdf.namedNode(resourceUri), rdf.namedNode(predicate), rdf.namedNode(collectionUri))],
        webId
      });
      return collectionUri;
    },
    async deleteAndDetach(ctx) {
      const { resourceUri, attachPredicate, jsonContext = DEFAULT_CONTEXT, webId } = ctx.params;
      const predicate = await expandPredicate(attachPredicate, jsonContext);
      const collectionUri = await this.getAttachedCollection(ctx, resourceUri, predicate, webId);
      if (!collectionUri)
        throw new Errors.MoleculerClientError(
          `No collection ${attachPredicate} attached to ${resourceUri}`,
          404,
          'NOT_FOUND'
        );

      await ctx.call('pod-resources.delete', { resourceUri: collectionUri, webId });
      await ctx.call('pod-resources.patch', {
        resourceUri,
        triplesToRemove: [rdf.quad(rdf.namedNode(resourceUri), rdf.namedNode(predicate), rdf.namedNode(collectionUri))],
        webId
      });
    },
    async add(ctx) {
      const { collectionUri, itemUri, webId } = ctx.params;
      await ctx.call('pod-resources.patch', {
        resourceUri: collectionUri,
        triplesToAdd: [rdf.quad(rdf.namedNode(collectionUri), rdf.namedNode(`${AS}items`), rdf.namedNode(itemUri))],
        webId
      });
    },
    async remove(ctx) {
      const { collectionUri, itemUri, webId } = ctx.params;
      await ctx.call('pod-resources.patch', {
        resourceUri: collectionUri,
        triplesToRemove: [rdf.quad(rdf.namedNode(collectionUri), rdf.namedNode(`${AS}items`), rdf.namedNode(itemUri))],
        webId
      });
    }
  }
};

export default PodCollectionsService;
