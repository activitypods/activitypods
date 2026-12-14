---
title: pod-outbox
---

Post activities to the outbox of the users. Created by [`startAgent`](/reference/agent/agent/). See [this page](/app-framework/agent/posting-as-the-user/) for usage examples.

## Actions

### `post`

The user must have given the `apods:PostOutbox` special right.

| Parameter     | Type            | Description                            |
| ------------- | --------------- | -------------------------------------- |
| `activity`    | `Object`        | Activity in JSON-LD                    |
| `jsonContext` | `String\|Array` | Context added if the activity has none |
| `webId`       | `String`        | WebID of the user                      |

Returns the URI of the activity.
