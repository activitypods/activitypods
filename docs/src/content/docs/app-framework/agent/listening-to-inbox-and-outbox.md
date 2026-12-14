---
title: Listening to inbox & outbox
sidebar:
  order: 2
---

The agent watches the inboxes and outboxes of the users who gave the `apods:ReadInbox` or `apods:ReadOutbox` [special rights](../introduction/#access-needs), with [Solid Notifications](/architecture/live-update/#solid-notifications) webhooks.

The [`pod-watcher`](/reference/agent/pod-watcher-service/) service creates the webhook channels when a user registers the app, deletes them when the rights are removed, and creates them again if they are lost. Nothing has to be done but declaring the handlers.

## Handling activities

Add the `PodActivitiesHandlerMixin` to a service and describe the activities to handle. `onReceive` is called for the activities of the inbox, `onEmit` for those of the outbox.

```ts
import { PodActivitiesHandlerMixin } from '@activitypods/agent';

export default {
  name: 'invitations',
  mixins: [PodActivitiesHandlerMixin],
  activities: {
    invite: {
      match: {
        type: 'Invite',
        object: {
          type: 'Event'
        }
      },
      async onEmit(ctx, activity, webId) {
        this.logger.info(`${webId} sent an invitation for ${activity.object.name}`);
      },
      async onReceive(ctx, activity, webId) {
        this.logger.info(`${webId} has been invited to ${activity.object.name}`);
      }
    }
  }
};
```

`webId` is the owner of the inbox or outbox. The parts of the activity used by the `match` pattern are dereferenced on behalf of this user: in the example above, `activity.object` is the whole event. The pattern works as the [ActivitiesHandlerMixin](https://semapps.org/docs/middleware/activitypub/activities-handler) of SemApps. It can also be a function `(activity, fetcher) => ({ match, dereferencedActivity })`.

The activities are processed in a queue. If a handler throws an error, it is called again later, up to 5 times. It may thus be called twice for the same activity.

## Watching without the mixin

The mixin calls the `watch` action of the `pod-watcher` service, which can also be used directly:

```ts
await ctx.call('pod-watcher.watch', {
  matcher: { type: 'Invite', object: { type: 'Event' } },
  actionName: 'my-service.my-action',
  boxTypes: ['inbox', 'outbox'],
  key: 'invite-event'
});
```

The action is called with `key`, `boxType` (`inbox` or `outbox`), `dereferencedActivity` and `webId`.
