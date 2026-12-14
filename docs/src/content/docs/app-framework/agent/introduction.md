---
title: Introduction
sidebar:
  order: 0
---

Many apps only need a [frontend](/app-framework/frontend/introduction/). A backend is needed to react to activities, to send notifications, to run tasks at a given time, or to act on the Pods when the users are not connected.

The [`@activitypods/agent`](/reference/agent/agent/) package provides this backend. It stores no data of its own: it acts on the Pods of its users with a key published in the client ID document of the app. It also serves the frontend, so that both share the same origin.

It requires Node.js 22 or later, and uses the [Moleculer](https://moleculer.services) framework, which the app installs too, as its services are Moleculer services. It has no other dependency: its data is kept in JSON files.

```bash
yarn add @activitypods/agent moleculer
```

```ts
// backend/index.ts
import path from 'node:path';
import { startAgent } from '@activitypods/agent';

await startAgent({
  dataDir: path.resolve('data'),
  manifestPath: path.resolve('frontend/app-manifest.json'),
  frontendDir: path.resolve('frontend/dist'),
  servicesDir: path.resolve('backend/services')
});
```

The services of the app, in `servicesDir`, can then use the services created by the agent:

- [Reading and writing resources](../reading-and-writing-resources/)
- [Listening to inbox & outbox](../listening-to-inbox-and-outbox/)
- [Posting as the user](../posting-as-the-user/)
- [Sending notifications](../sending-notifications/)
- [Timers](/reference/agent/timer-service/)

## Access needs

The access needs of the app are declared in its [`app-manifest.json`](/reference/frontend/app-manifest/), from which the agent generates the client ID document. The users accept them when they register the app on their Pod provider.

Besides the shape trees of the data, the app may ask for these special rights:

| Special right            | Needed to                                                           |
| ------------------------ | ------------------------------------------------------------------- |
| `apods:ReadInbox`        | [Watch](../listening-to-inbox-and-outbox/) the user's inbox         |
| `apods:ReadOutbox`       | [Watch](../listening-to-inbox-and-outbox/) the user's outbox        |
| `apods:PostOutbox`       | [Post as the user](../posting-as-the-user/)                         |
| `apods:CreateCollection` | [Create collections](../reading-and-writing-resources/#collections) |

## Acting on behalf of the users

Every request of the agent is signed with its key, using [HTTP signatures](/architecture/authentication/#http-signature). The Pod provider gives it the rights the user granted to the app.

Two parameters are used by the services of the agent:

- `webId`: the user on behalf of whom the app acts. The request is then made as if it came from the user, within the limits of the access needs. If the resource is on another server, it goes through the [proxy endpoint](/architecture/authentication/#proxy-endpoint) of the user. Without `webId`, the request is made in the name of the app, for example on the Pod of a group which registered it.
- `podWebId`: the Pod on which the app acts, when it isn't given by a URI, for example to find a container. It is the WebID of the user or group who owns the Pod, and defaults to `webId`.

## Registrations

The Pod provider notifies the agent, in its inbox, when a user registers the app, changes the rights or removes it. The [`registrations`](/reference/agent/registrations-service/) service keeps the list of these users in `registrations.json`, and emits the `app.registered`, `app.upgraded` and `app.unregistered` events.

## Developing with other languages

Since we are using documented standards and protocols, you can use any language you want to create your backend. In that case, you should have a look at the [key concepts](/key-concepts/) and [architecture](/architecture/application-interoperability/) pages to know about these standards.
