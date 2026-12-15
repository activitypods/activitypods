---
title: Mixins
---

## `PodResourcesHandlerMixin`

Actions on the resources of a shape tree. See [this page](/app-framework/agent/reading-and-writing-resources/#a-service-for-a-type-of-resources) for usage examples.

### Settings

| Setting        | Type            | Description                                                                           |
| -------------- | --------------- | ------------------------------------------------------------------------------------- |
| `shapeTreeUri` | `String`        | Shape tree of the resources, which must be in the access needs                        |
| `type`         | `String\|Array` | Types of the resources. By default, the target classes of the shape of the shape tree |
| `jsonContext`  | `String\|Array` | Context of the resources. ActivityStreams by default                                  |

### Actions

| Action                          | Description                                                                                                                             |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `getContainerUri`               | The container of the shape tree in the Pod given with `podWebId` or, by default, `webId`                                                |
| `post`, `list`                  | As those of [`pod-resources`](/reference/agent/pod-resources-service/). Without `containerUri`, the container of the shape tree is used |
| `get`, `put`, `patch`, `delete` | As those of [`pod-resources`](/reference/agent/pod-resources-service/)                                                                  |

### Methods

| Method                              | Description                                        |
| ----------------------------------- | -------------------------------------------------- |
| `onCreate(ctx, resource, webId)`    | Called when a user creates a resource of this type |
| `onUpdate(ctx, resource, webId)`    | Called when a user updates a resource of this type |
| `onDelete(ctx, resourceUri, webId)` | Called when a user deletes a resource of this type |

They are optional. When one of them is defined, the outboxes of the users are [watched](/reference/agent/pod-watcher-service/): the app needs the `apods:ReadOutbox` special right.

## `PodCollectionsHandlerMixin`

Attach a collection to every resource of a shape tree, when it is created. It includes the `PodResourcesHandlerMixin`. See [this page](/app-framework/agent/reading-and-writing-resources/#attaching-collections-automatically) for usage examples.

### Settings

| Setting             | Type      | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `attachPredicate`   | `String`  | Predicate used to attach the collection                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `collectionOptions` | `Object`  | [Options](/reference/agent/pod-collections-service/#collection-options) of the collections                                                                                                                                                                                                                                                                                                                                                                 |
| `createWacGroup`    | `Boolean` | Keep a [WAC group](/reference/agent/pod-wac-groups-service/) with the items of each collection, to give them rights with [`pod-permissions`](/reference/agent/pod-permissions-service/). The group has the path of the collection under `/_groups` (see [`getUriFromCollectionUri`](/reference/agent/pod-wac-groups-service/#geturifromcollectionuri)), and is deleted with it. The app needs the `apods:CreateWacGroup` special right. `false` by default |

### Actions

| Action                         | Description                                                                           |
| ------------------------------ | ------------------------------------------------------------------------------------- |
| `createAndAttach`              | Create the collection of `resourceUri` and attach it                                  |
| `deleteAndDetach`              | Delete the collection of `resourceUri` and detach it                                  |
| `getAttached`                  | The collection of `resourceUri`, or `null`                                            |
| `getCollectionUriFromResource` | Same as `getAttached`, from a `resource` already fetched                              |
| `add`, `remove`                | Add or remove `itemUri` from `collectionUri`                                          |
| `createAndAttachMissing`       | Attach a collection to the existing resources of all the users who registered the app |

## `ShapeTreeFetcherMixin`

Add a `getTypes()` method, which returns the full URIs of the `type` setting or, by default, the target classes of the shape of the `shapeTreeUri` setting. They are fetched on first use.
