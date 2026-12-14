---
title: pod-resources
---

Read and write LDP resources with the signature of the agent. Created by [`startAgent`](/reference/agent/agent/). See [this page](/app-framework/agent/reading-and-writing-resources/) for usage examples.

All actions accept a `webId` parameter: the WebID of the user on behalf of whom the request is made. Without it, the request is made in the name of the app. If the Pod provider returns an error, the action throws an error with the same code.

## Settings

| Setting       | Type            | Default                                                                           | Description                                                                  |
| ------------- | --------------- | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `jsonContext` | `String\|Array` | `['https://www.w3.org/ns/activitystreams', { ldp: 'http://www.w3.org/ns/ldp#' }]` | Added to the resources without context, and used to compact the fetched ones |

## Actions

### `get`

| Parameter     | Type            | Description                          |
| ------------- | --------------- | ------------------------------------ |
| `resourceUri` | `String`        | Resource to fetch                    |
| `jsonContext` | `String\|Array` | Context used to compact the resource |
| `webId`       | `String`        | WebID of the user                    |

Returns the resource, compacted with its own context and the given one.

### `list`

Same as `get`, with a `containerUri` parameter.

### `post`

| Parameter      | Type            | Description                                  |
| -------------- | --------------- | -------------------------------------------- |
| `containerUri` | `String`        | Container where the resource will be created |
| `resource`     | `Object`        | Resource in JSON-LD                          |
| `jsonContext`  | `String\|Array` | Context added if the resource has none       |
| `webId`        | `String`        | WebID of the user                            |

Returns the URI of the created resource.

### `put`

Replace a resource. If it was changed between the `get` and the `put`, the changes are lost: use `patch` whenever possible.

| Parameter     | Type            | Description                            |
| ------------- | --------------- | -------------------------------------- |
| `resource`    | `Object`        | Resource in JSON-LD, with its `id`     |
| `jsonContext` | `String\|Array` | Context added if the resource has none |
| `webId`       | `String`        | WebID of the user                      |

### `patch`

| Parameter         | Type     | Description                                                                          |
| ----------------- | -------- | ------------------------------------------------------------------------------------ |
| `resourceUri`     | `String` | Resource to change                                                                   |
| `triplesToAdd`    | `Array`  | Triples conforming with the [RDF/JS data model](https://rdf.js.org/data-model-spec/) |
| `triplesToRemove` | `Array`  | Triples conforming with the [RDF/JS data model](https://rdf.js.org/data-model-spec/) |
| `webId`           | `String` | WebID of the user                                                                    |

The `sparqlUpdate(triplesToAdd, triplesToRemove)` function, which writes the SPARQL Update sent to the Pod, is also exported.

### `delete`

| Parameter     | Type     | Description        |
| ------------- | -------- | ------------------ |
| `resourceUri` | `String` | Resource to delete |
| `webId`       | `String` | WebID of the user  |
