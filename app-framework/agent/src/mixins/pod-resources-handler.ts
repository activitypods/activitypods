import type { Context, ServiceSchema } from 'moleculer';
import ShapeTreeFetcherMixin from './shape-tree-fetcher.ts';
import { arrayOf, expandTypes, getId } from '../jsonld.ts';
import { matchActivity, type Fetcher } from '../match-activity.ts';

// The methods which may be defined by the service, and the activities which trigger them
const HOOKS = { onCreate: 'Create', onUpdate: 'Update', onDelete: 'Delete' } as const;
type Hook = keyof typeof HOOKS;

/**
 * Actions on the resources of a shape tree, whose container is found with the access grants of the app.
 * The onCreate(ctx, resource, webId), onUpdate(ctx, resource, webId) and onDelete(ctx, resourceUri, webId)
 * methods are called for the activities of the watched outboxes.
 */
const PodResourcesHandlerMixin: Partial<ServiceSchema> = {
  mixins: [ShapeTreeFetcherMixin],
  dependencies: ['pod-resources', 'pod-containers', 'pod-watcher'],
  async started() {
    for (const [hook, activityType] of Object.entries(HOOKS) as [Hook, string][]) {
      if (typeof this[hook] !== 'function') continue;
      await this.broker.call('pod-watcher.watch', {
        matcher: (activity: any, fetcher: Fetcher) => this.matchResourceActivity(activityType, activity, fetcher),
        actionName: `${this.name}.processResourceActivity`,
        boxTypes: ['outbox'],
        key: hook
      });
    }
  },
  methods: {
    async matchResourceActivity(activityType: string, activity: any, fetcher: Fetcher) {
      const result = await matchActivity({ type: activityType }, activity, fetcher);
      if (!result.match) return result;
      const { dereferencedActivity } = result;

      let { object } = dereferencedActivity;
      if (typeof object === 'string') object = (await fetcher(object)) || object;
      // The type of a deleted resource is kept by its tombstone
      const types = await expandTypes(
        arrayOf(object?.[activityType === 'Delete' ? 'formerType' : 'type'])
          .map(getId)
          .filter((type): type is string => !!type),
        object?.['@context'] ?? dereferencedActivity['@context'] ?? this.settings.jsonContext
      );
      const expectedTypes: string[] = await this.getTypes();
      return {
        match: types.some(type => expectedTypes.includes(type)),
        dereferencedActivity: { ...dereferencedActivity, object }
      };
    },
    async withContainer(ctx: Context<Record<string, any>>) {
      if (ctx.params.containerUri) return ctx.params;
      const containerUri = await this.actions.getContainerUri(ctx.params, { parentCtx: ctx });
      return { ...ctx.params, containerUri };
    }
  },
  actions: {
    // The container of the storage given with podWebId or, by default, webId
    async getContainerUri(ctx) {
      const { podWebId, webId } = ctx.params;
      const containerUri = await ctx.call('pod-containers.getByShapeTree', {
        shapeTreeUri: this.settings.shapeTreeUri,
        podWebId: podWebId ?? webId
      });
      if (!containerUri) throw new Error(`No container for ${this.settings.shapeTreeUri} in ${podWebId ?? webId}`);
      return containerUri;
    },
    async post(ctx) {
      return ctx.call('pod-resources.post', {
        jsonContext: this.settings.jsonContext,
        ...(await this.withContainer(ctx))
      });
    },
    async list(ctx) {
      return ctx.call('pod-resources.list', {
        jsonContext: this.settings.jsonContext,
        ...(await this.withContainer(ctx))
      });
    },
    get(ctx) {
      return ctx.call('pod-resources.get', { jsonContext: this.settings.jsonContext, ...ctx.params });
    },
    put(ctx) {
      return ctx.call('pod-resources.put', { jsonContext: this.settings.jsonContext, ...ctx.params });
    },
    patch(ctx) {
      return ctx.call('pod-resources.patch', ctx.params);
    },
    delete(ctx) {
      return ctx.call('pod-resources.delete', ctx.params);
    },
    processResourceActivity(ctx) {
      const { key, dereferencedActivity, webId } = ctx.params as {
        key: Hook;
        dereferencedActivity: any;
        webId: string;
      };
      const { object } = dereferencedActivity;
      return key === 'onDelete' ? this.onDelete(ctx, getId(object), webId) : this[key](ctx, object, webId);
    }
  }
};

export default PodResourcesHandlerMixin;
