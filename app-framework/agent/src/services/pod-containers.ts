import { Errors, type ServiceSchema } from 'moleculer';
import PodFetcherMixin from '../mixins/pod-fetcher.ts';
import { arrayOf, compact, DEFAULT_CONTEXT, expandTypes, getId } from '../jsonld.ts';

const SOLID_CONTEXT = { solid: 'http://www.w3.org/ns/solid/terms#' };

// Finds the containers of a storage (the WebID of a user or a group)
const PodContainersService: ServiceSchema = {
  name: 'pod-containers',
  mixins: [PodFetcherMixin],
  actions: {
    // The data registration given by the access grant of the app
    async getByShapeTree(ctx) {
      const { shapeTreeUri, podWebId } = ctx.params;
      return (await this.getContainerUri(ctx, podWebId, shapeTreeUri)) ?? null;
    },
    // The first container of the public type index which holds this type
    async getByType(ctx) {
      const { type, podWebId, jsonContext = DEFAULT_CONTEXT } = ctx.params;
      const [expandedType] = await expandTypes([type], jsonContext);
      if (!expandedType) throw new Errors.MoleculerClientError(`Unknown type ${type}`, 400, 'BAD_REQUEST');

      const storage = await compact(await this.fetchStorage(podWebId), SOLID_CONTEXT);
      const typeIndexUri = getId(storage['solid:publicTypeIndex']);
      if (!typeIndexUri) return null;

      const compacted = await compact(await this.getJson(ctx, typeIndexUri), SOLID_CONTEXT);
      const nodes: any[] = arrayOf(compacted['@graph'] ?? compacted);
      const typeIndex = nodes.find(node => node['solid:hasTypeRegistration']);
      for (const entry of arrayOf(typeIndex?.['solid:hasTypeRegistration'])) {
        // A reference compacts to a node with only an @id
        const registration =
          Object.keys(entry).length > 1
            ? entry
            : (nodes.find(node => getId(node) === getId(entry) && node !== entry && Object.keys(node).length > 1) ??
              (await compact(await this.getJson(ctx, getId(entry)!), SOLID_CONTEXT)));
        const types = await expandTypes(
          arrayOf(registration['solid:forClass'])
            .map(getId)
            .filter((t): t is string => !!t),
          jsonContext
        );
        const containerUri = getId(registration['solid:instanceContainer']);
        if (containerUri && types.includes(expandedType)) return containerUri;
      }
      return null;
    }
  }
};

export default PodContainersService;
