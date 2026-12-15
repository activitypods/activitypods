---
title: pod-collections
---

Create ActivityStreams collections, attach them to resources, and add or remove items. Created by [`startAgent`](/reference/agent/agent/). See [this page](/app-framework/agent/reading-and-writing-resources/#collections) for usage examples.

All actions accept a `webId` parameter: the WebID of the user on behalf of whom the requests are made. Without it, they are made in the name of the app.

The predicates may be full URIs, or prefixed names of the `jsonContext` parameter (ActivityStreams by default).

## Actions

### `createAndAttach`

Create a collection and attach it to a resource. If a collection is already attached with this predicate, it is returned instead.

| Parameter           | Type            | Description                                                                                                                                                          |
| ------------------- | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `resourceUri`       | `String`        | Resource to which the collection is attached                                                                                                                         |
| `attachPredicate`   | `String`        | Predicate used to attach the collection                                                                                                                              |
| `collectionOptions` | `Object`        | See [below](#collection-options)                                                                                                                                     |
| `containerUri`      | `String`        | Where the collection is created. By default, the container of collections of the type index of the storage. The app needs the `apods:CreateCollection` special right |
| `podWebId`          | `String`        | Pod where the container of collections is searched. By default, `webId`                                                                                              |
| `jsonContext`       | `String\|Array` | Context used to expand the predicate                                                                                                                                 |
| `webId`             | `String`        | WebID of the user                                                                                                                                                    |

Returns the URI of the collection.

#### Collection options

| Option             | Type      | Description                                               |
| ------------------ | --------- | --------------------------------------------------------- |
| `ordered`          | `Boolean` | Create an `OrderedCollection`                             |
| `summary`          | `String`  | Description of the collection                             |
| `itemsPerPage`     | `Number`  | Paginate the collection                                   |
| `dereferenceItems` | `Boolean` | Return the whole items instead of their URIs              |
| `sortPredicate`    | `String`  | Predicate used to sort the items of an ordered collection |
| `sortOrder`        | `String`  | `semapps:AscOrder` or `semapps:DescOrder`                 |

### `deleteAndDetach`

Delete the collection attached to a resource, and detach it.

| Parameter         | Type     | Description                                  |
| ----------------- | -------- | -------------------------------------------- |
| `resourceUri`     | `String` | Resource to which the collection is attached |
| `attachPredicate` | `String` | Predicate used to attach the collection      |
| `webId`           | `String` | WebID of the user                            |

### `getAttached`

Return the URI of the collection attached to a resource, or `null`. Same parameters as `deleteAndDetach`.

### `getAttachedFromResource`

Same as `getAttached`, from a resource already fetched.

| Parameter         | Type            | Description                                                  |
| ----------------- | --------------- | ------------------------------------------------------------ |
| `resource`        | `Object`        | The resource, in JSON-LD                                     |
| `attachPredicate` | `String`        | Predicate used to attach the collection                      |
| `jsonContext`     | `String\|Array` | Context of the resource if it has none, and of the predicate |

### `getItems`

Return the URIs of the items of a collection.

| Parameter       | Type     | Description       |
| --------------- | -------- | ----------------- |
| `collectionUri` | `String` | The collection    |
| `webId`         | `String` | WebID of the user |

### `add` and `remove`

| Parameter       | Type     | Description           |
| --------------- | -------- | --------------------- |
| `collectionUri` | `String` | The collection        |
| `itemUri`       | `String` | Item to add or remove |
| `webId`         | `String` | WebID of the user     |
