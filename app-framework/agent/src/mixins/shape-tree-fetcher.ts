import jsonld from 'jsonld';
import type { ServiceSchema } from 'moleculer';
import { DEFAULT_CONTEXT, arrayOf, expandTypes, getId } from '../jsonld.ts';

const SHAPE = 'http://www.w3.org/ns/shapetrees#shape';
const TARGET_CLASS = 'http://www.w3.org/ns/shacl#targetClass';

const fetchNodes = async (url: string): Promise<any[]> => {
  const res = await fetch(url, { headers: { Accept: 'application/ld+json' } });
  if (!res.ok) throw new Error(`Could not fetch ${url} (${res.status})`);
  return jsonld.expand(await res.json());
};

const findValues = (nodes: any[], predicate: string) =>
  nodes.flatMap(node => arrayOf(node[predicate]).map(getId)).filter((value): value is string => !!value);

/**
 * Finds the types of the resources of a shape tree, from the target classes of its shape.
 * They are loaded on first use, so that the shape repository is not needed to start the agent.
 */
const ShapeTreeFetcherMixin: Partial<ServiceSchema> = {
  settings: {
    shapeTreeUri: null,
    // Set it to avoid fetching the shape tree. Prefixed names are expanded with jsonContext
    type: null,
    jsonContext: DEFAULT_CONTEXT
  },
  methods: {
    getTypes(): Promise<string[]> {
      if (!this.typesPromise) {
        this.typesPromise = this.loadTypes();
        this.typesPromise.catch(() => {
          this.typesPromise = undefined;
        });
      }
      return this.typesPromise;
    },
    async loadTypes(): Promise<string[]> {
      const { type, shapeTreeUri, jsonContext } = this.settings;
      if (type) return expandTypes(arrayOf(type), jsonContext);
      if (!shapeTreeUri) throw new Error(`The service ${this.name} needs a shapeTreeUri or a type setting`);

      const [shapeUri] = findValues(await fetchNodes(shapeTreeUri), SHAPE);
      if (!shapeUri) throw new Error(`No shape for the shape tree ${shapeTreeUri}`);
      const types = findValues(await fetchNodes(shapeUri), TARGET_CLASS);
      if (types.length === 0) throw new Error(`No target class in the shape ${shapeUri}`);
      return types;
    }
  }
};

export default ShapeTreeFetcherMixin;
