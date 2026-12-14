---
title: timer
---

Call an action at a given time, or repeatedly. The timers are kept in `timers.json`, so they survive restarts. The timers missed while the agent was stopped are run on start. Created by [`startAgent`](/reference/agent/agent/).

```ts
await ctx.call('timer.set', {
  key: ['reminder', eventUri],
  time: event.startTime,
  actionName: 'events.remind',
  params: { eventUri }
});
```

If the action throws an error, it is called again after 3 minutes, then with an increasing delay, during about 12 hours.

## Actions

### `set`

Set a timer. A timer with the same key is replaced.

| Parameter    | Type            | Description                                                 |
| ------------ | --------------- | ----------------------------------------------------------- |
| `key`        | `String\|Array` | Key of the timer                                            |
| `time`       | `String\|Date`  | When the action is called. A past time calls it right away  |
| `actionName` | `String`        | Action to call                                              |
| `params`     | `Object`        | Parameters of the action                                    |
| `repeat`     | `Number`        | Call the action again every given milliseconds, from `time` |

### `get`

Return `{ actionName, params, time }` if the timer is pending, otherwise `false`.

| Parameter | Type            | Description      |
| --------- | --------------- | ---------------- |
| `key`     | `String\|Array` | Key of the timer |

### `delete`

Delete a timer.

| Parameter | Type            | Description      |
| --------- | --------------- | ---------------- |
| `key`     | `String\|Array` | Key of the timer |
