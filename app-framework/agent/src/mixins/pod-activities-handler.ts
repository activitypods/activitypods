import type { ServiceSchema } from 'moleculer';

/**
 * Handlers of the activities of the watched inboxes (onReceive) and outboxes (onEmit), declared in an
 * `activities` object: `{ key: { match, onReceive(ctx, activity, webId), onEmit(ctx, activity, webId) } }`
 */
const PodActivitiesHandlerMixin: Partial<ServiceSchema> = {
  dependencies: ['pod-watcher'],
  async started() {
    const activities = this.schema.activities;
    if (!activities) throw new Error(`No activities defined for service ${this.name}`);

    for (const [key, handler] of Object.entries<any>(activities)) {
      await this.broker.call('pod-watcher.watch', {
        matcher: typeof handler.match === 'function' ? handler.match.bind(this) : handler.match,
        actionName: `${this.name}.processActivity`,
        boxTypes: [...(handler.onReceive ? ['inbox'] : []), ...(handler.onEmit ? ['outbox'] : [])],
        key
      });
    }
  },
  actions: {
    async processActivity(ctx) {
      const { key, boxType, dereferencedActivity, webId } = ctx.params;
      const handler = this.schema.activities[key];
      const process = boxType === 'inbox' ? handler?.onReceive : handler?.onEmit;
      if (!process) {
        this.logger.warn(`No ${boxType === 'inbox' ? 'onReceive' : 'onEmit'} for the activity ${key}`);
        return;
      }
      return process.call(this, ctx, dereferencedActivity, webId);
    }
  }
};

export default PodActivitiesHandlerMixin;
