---
title: pod-containers
---

Find the containers of a Pod, given by the WebID of its owner (a user or a group). Created by [`startAgent`](/reference/agent/agent/).

## Actions

### `getByShapeTree`

Return the container given by the access grants of the app for this shape tree, or `null`.

| Parameter      | Type     | Description                                                        |
| -------------- | -------- | ------------------------------------------------------------------ |
| `shapeTreeUri` | `String` | Shape tree, which must be in the access needs                      |
| `podWebId`     | `String` | WebID of the user or group who owns the Pod and registered the app |

### `getByType`

Return the first container of the public type index which holds this type, or `null`.

| Parameter     | Type            | Description                                                 |
| ------------- | --------------- | ----------------------------------------------------------- |
| `type`        | `String`        | Type, for example `as:Event` or a full URI                  |
| `podWebId`    | `String`        | WebID of the user or group who owns the Pod                 |
| `jsonContext` | `String\|Array` | Context used to expand the type. ActivityStreams by default |
