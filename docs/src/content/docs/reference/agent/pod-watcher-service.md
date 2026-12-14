---
title: pod-watcher
---

Watch the inboxes and outboxes of the users who gave the `apods:ReadInbox` or `apods:ReadOutbox` special rights, and pass their new activities to the handlers. Created by [`startAgent`](/reference/agent/agent/). See [this page](/app-framework/agent/listening-to-inbox-and-outbox/) for usage examples.

A [Solid Notifications](/architecture/live-update/#solid-notifications) webhook channel is created, in the name of the agent, when a user registers the app or gives these rights. It is deleted when the rights are removed.

The listeners are kept in memory. The URL of each webhook is computed from the WebID, the box and the key of the agent, so it doesn't change on restart. On start, and once a day, the agent asks the Pod providers for the channels again: they return the existing ones, or create them again if they were lost, for example while the agent was stopped. At most 5 channels are checked at the same time.

The activities received by the webhooks are fetched and matched, then each matching handler is called. If it fails, it is kept in `jobs.json` and tried again up to 5 times.

## Settings

| Setting         | Type     | Default    | Description                    |
| --------------- | -------- | ---------- | ------------------------------ |
| `checkInterval` | `Number` | `86400000` | Interval between checks, in ms |

## Actions

### `watch`

| Parameter    | Type               | Description                                                                                                |
| ------------ | ------------------ | ---------------------------------------------------------------------------------------------------------- |
| `matcher`    | `Object\|Function` | Pattern of the activities, as the `match` of the [`PodActivitiesHandlerMixin`](#podactivitieshandlermixin) |
| `actionName` | `String`           | Action called with `{ key, boxType, dereferencedActivity, webId }`                                         |
| `boxTypes`   | `Array`            | `inbox`, `outbox` or both                                                                                  |
| `key`        | `String`           | Passed to the action                                                                                       |

### `check`

Check the channels of a user right away, and return their listeners.

| Parameter | Type     | Description                                     |
| --------- | -------- | ----------------------------------------------- |
| `webId`   | `String` | WebID of a user or group who registered the app |

### `listListeners`

Return the watched boxes: `{ id, webId, box, topic, channelUri }`.

## `PodActivitiesHandlerMixin`

Declare handlers in an `activities` object. Each handler has:

| Property    | Type               | Description                                                                                        |
| ----------- | ------------------ | -------------------------------------------------------------------------------------------------- |
| `match`     | `Object\|Function` | Pattern of the activity. The parts it describes are dereferenced on behalf of the owner of the box |
| `onReceive` | `Function`         | `(ctx, activity, webId)`, called for the activities of the inbox                                   |
| `onEmit`    | `Function`         | `(ctx, activity, webId)`, called for the activities of the outbox                                  |

The `matchActivity(matcher, activity, fetcher)` function is also exported.
