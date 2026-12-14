---
title: Reading and writing resources
sidebar:
  order: 1
---

The Pods are read and written with the [LDP specification](/architecture/resources-management/). The [`pod-resources`](/reference/agent/pod-resources-service/) service sends the requests with the signature of the agent.

## Finding the containers

The container of a type of data is given by the access grants of the app:

```ts
const containerUri = await ctx.call('pod-containers.getByShapeTree', {
  shapeTreeUri: 'https://shapes.activitypods.org/shapetrees/as/Event',
  podWebId: 'http://localhost:3000/alice'
});
```

The shape tree must be one of the [access needs](../introduction/#access-needs) of the app.

## Reading and writing resources

```ts
const resourceUri = await ctx.call('pod-resources.post', {
  containerUri,
  resource: {
    type: 'Event',
    name: 'Birthday party'
  },
  webId: 'http://localhost:3000/alice'
});

const resource = await ctx.call('pod-resources.get', {
  resourceUri,
  webId: 'http://localhost:3000/alice'
});
```

The `webId` parameter is the user on behalf of whom the request is made (see the [introduction](../introduction/#acting-on-behalf-of-the-users)). Without it, the request is made in the name of the app: it can be used for the data of a group which registered the app.

If the Pod provider returns an error, the action throws an error with the same code.

:::tip[Remote resources]
If the resource is not in the Pod of the user given with `webId`, the request goes through the [proxy endpoint](/architecture/authentication/#proxy-endpoint) of the user. The proxy only allows the data requested by the app.
:::

To change a few properties, use the `patch` action, with [RDF/JS](https://rdf.js.org/data-model-spec/) triples:

```ts
import rdf from '@rdfjs/data-model';

await ctx.call('pod-resources.patch', {
  resourceUri,
  triplesToAdd: [
    rdf.quad(
      rdf.namedNode(resourceUri),
      rdf.namedNode('https://www.w3.org/ns/activitystreams#summary'),
      rdf.literal('An incredible party')
    )
  ],
  webId: 'http://localhost:3000/alice'
});
```

## A service for a type of resources

Since your app is likely to deal mainly with certain types of resources, the `PodResourcesHandlerMixin` gives a service the same actions as `pod-resources`, without the need of a `containerUri` for `post` and `list`: it is found with the shape tree.

```ts
import { PodResourcesHandlerMixin } from '@activitypods/agent';

export default {
  name: 'events',
  mixins: [PodResourcesHandlerMixin],
  settings: {
    shapeTreeUri: 'https://shapes.activitypods.org/shapetrees/as/Event'
  }
};
```

```ts
const eventUri = await ctx.call('events.post', {
  resource: { type: 'Event', name: 'Birthday party' },
  webId: 'http://localhost:3000/alice'
});
```

### Reacting to changes

If the service has `onCreate`, `onUpdate` or `onDelete` methods, they are called for the `Create`, `Update` and `Delete` activities of the [watched outboxes](../listening-to-inbox-and-outbox/) whose object has the type of the shape tree. The app needs the `apods:ReadOutbox` special right.

```ts
export default {
  name: 'events',
  mixins: [PodResourcesHandlerMixin],
  settings: {
    shapeTreeUri: 'https://shapes.activitypods.org/shapetrees/as/Event'
  },
  methods: {
    async onCreate(ctx, resource, webId) {
      // The resource is the created event
    },
    async onUpdate(ctx, resource, webId) {},
    async onDelete(ctx, resourceUri, webId) {}
  }
};
```

The type is the target class of the shape of the shape tree. Set the `type` setting to avoid fetching them.

## Collections

In ActivityPub, [ActivityStreams collections](https://www.w3.org/TR/activitystreams-core/#collections) are frequently used to handle side-effects. For example, when a `Follow` activity is sent, the actor is added to the `as:followers` collection.

The [`pod-collections`](/reference/agent/pod-collections-service/) service creates collections, attaches them to resources and adds or removes items:

```ts
const collectionUri = await ctx.call('pod-collections.createAndAttach', {
  resourceUri: eventUri,
  attachPredicate: 'http://activitypods.org/ns/core#attendees',
  collectionOptions: { ordered: false, summary: 'Event attendees' },
  webId: 'http://localhost:3000/alice'
});

await ctx.call('pod-collections.add', {
  collectionUri,
  itemUri: 'http://localhost:3000/bob',
  webId: 'http://localhost:3000/alice'
});
```

If a collection is already attached to the resource with the same predicate, for example by another app, it is returned instead.

Creating a collection requires the `apods:CreateCollection` special right. It is created in the container of collections given by the type index of the storage.

### Attaching collections automatically

To attach a collection to every resource of a shape tree, use the `PodCollectionsHandlerMixin`:

```ts
import { PodCollectionsHandlerMixin } from '@activitypods/agent';

export default {
  name: 'attendees',
  mixins: [PodCollectionsHandlerMixin],
  settings: {
    shapeTreeUri: 'https://shapes.activitypods.org/shapetrees/as/Event',
    attachPredicate: 'http://activitypods.org/ns/core#attendees',
    collectionOptions: {
      ordered: false,
      summary: 'Event attendees'
    }
  }
};
```

When a user creates an event, a collection is created and attached to it. The app needs the `apods:ReadOutbox` special right. To attach collections to the existing resources of the users who registered the app, call the `createAndAttachMissing` action.
