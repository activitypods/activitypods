---
title: '@activitypods/agent'
sidebar:
  order: 0
---

The backend of ActivityPods apps. The app has no Pod: the agent acts on the Pods of its users with a key published in its client ID document. It also serves the frontend, so that both share the same origin. See the [introduction](/app-framework/agent/introduction/) for an overview.

It requires Node.js 22 or later, and uses the [Moleculer](https://moleculer.services) framework. It has no other dependency: its data is kept in JSON files.

## `startAgent`

Start the Moleculer broker with the [base services](#base-services), the services of the app, and an Express server.

```ts
import path from 'node:path';
import { startAgent } from '@activitypods/agent';

await startAgent({
  dataDir: path.resolve('data'),
  manifestPath: path.resolve('frontend/app-manifest.json'),
  frontendDir: path.resolve('frontend/dist'),
  servicesDir: path.resolve('backend/services')
});
```

### Options

| Option          | Type      | Default                                 | Description                                                                                               |
| --------------- | --------- | --------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `dataDir`       | `String`  | **required**                            | Where the key of the agent and the configuration of the app are kept (see [data files](#data-files))      |
| `manifestPath`  | `String`  | **required**                            | Path of the [`app-manifest.json`](/reference/frontend/app-manifest/) file                                 |
| `frontendDir`   | `String`  | **required**                            | Build of the frontend, served in production                                                               |
| `servicesDir`   | `String`  |                                         | Directory of the services of the app, loaded from the `*.service.ts` and `*.service.js` files             |
| `publicUrl`     | `String`  | `PUBLIC_URL` or `http://localhost:4000` | URL of the app                                                                                            |
| `port`          | `Number`  | `PORT` or `4000`                        | Port of the Express server                                                                                |
| `viteUrl`       | `String`  | `http://127.0.0.1:<VITE_PORT or 5173>`  | Vite dev server, reached through the backend in development                                               |
| `production`    | `Boolean` | `NODE_ENV === 'production'`             | In production, the files of `frontendDir` are served. Otherwise, the requests are proxied to Vite         |
| `brokerOptions` | `Object`  |                                         | [Options](https://moleculer.services/docs/0.14/configuration.html#Broker-options) of the Moleculer broker |

### Return value

| Property | Type            | Description                |
| -------- | --------------- | -------------------------- |
| `broker` | `ServiceBroker` | The Moleculer broker       |
| `app`    | `Express`       | The Express application    |
| `server` | `http.Server`   | The HTTP server, listening |

### Routes

| Route                                  | Description                                                                                                    |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `GET /app.json`, `GET /access-needs/*` | The [client ID document](#client-documents) and the access needs, served with CORS headers                     |
| `GET /.well-known/nodeinfo`            | [NodeInfo](https://nodeinfo.diaspora.software) of the app, with the number of registrations as number of users |
| `POST /inbox`                          | Activities about the registrations of the app, sent by the Pod providers. The signature is checked             |
| `POST /.webhooks/:id`                  | Notifications of the [watched](/reference/agent/pod-watcher-service/) inboxes and outboxes                     |
| `/api/*`                               | The routes added by the services with [`api.addRoute`](#api)                                                   |
| Any other route                        | The frontend: the files of `frontendDir` with `index.html` as fallback, or the Vite dev server                 |

Errors are returned as `{ message, type }`, with the code of the Moleculer error. Unexpected errors are logged and returned as a 500 `Internal error`.

### Data files

| File                   | Written by                                                                                                                                                             | Description                                                              |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `agent-key.pem`        | [`agent`](#agent)                                                                                                                                                      | Private key of the agent, generated on the first start                   |
| `settings.json`        | [`AppSettingsService`](#appsettingsservice)                                                                                                                            | Name and description chosen by the admins                                |
| `app-storage.json`     | [`AppStorageService`](#appstorageservice)                                                                                                                              | The collective storage of the app, once configured                       |
| `pending-storage.json` | [`AppStorageService`](#appstorageservice)                                                                                                                              | The storage chosen during the configuration                              |
| `registrations.json`   | [`registrations`](/reference/agent/registrations-service/)                                                                                                             | The users and groups who registered the app                              |
| `timers.json`          | [`timer`](/reference/agent/timer-service/)                                                                                                                             | The pending timers                                                       |
| `jobs.json`            | [`pod-watcher`](/reference/agent/pod-watcher-service/), [`pod-notifications`](/reference/agent/pod-notifications-service/), [`timer`](/reference/agent/timer-service/) | The jobs which failed and wait to be tried again. Empty most of the time |

The watched boxes are kept in memory: on start, the agent asks the Pod providers for their webhook channels again.

:::caution
Back up the `dataDir`. Without `app-storage.json`, the app must be configured again. Without `registrations.json`, the agent doesn't know which users registered the app until they change its rights: only the collective storage of an [`AppStorageService`](#appstorageservice) is found again on start.
:::

`settings.json` and `app-storage.json` can be edited by hand: they are reloaded without restarting. Deleting `app-storage.json` brings the app back to its configuration page. The other files must only be edited while the agent is stopped.

A single instance of the agent may use a `dataDir`.

## Base services

These services are always created by `startAgent`. Besides those described below:

| Service                                                            | Description                                                     |
| ------------------------------------------------------------------ | --------------------------------------------------------------- |
| [`pod-resources`](/reference/agent/pod-resources-service/)         | Read and write LDP resources                                    |
| [`pod-containers`](/reference/agent/pod-containers-service/)       | Find the containers of a storage                                |
| [`pod-collections`](/reference/agent/pod-collections-service/)     | Create and change ActivityStreams collections                   |
| [`pod-outbox`](/reference/agent/pod-outbox-service/)               | Post activities on behalf of the users                          |
| [`pod-notifications`](/reference/agent/pod-notifications-service/) | Send notifications to the users                                 |
| [`pod-permissions`](/reference/agent/pod-permissions-service/)     | Change the WAC permissions of resources                         |
| [`pod-wac-groups`](/reference/agent/pod-wac-groups-service/)       | Create and change WAC groups                                    |
| [`registrations`](/reference/agent/registrations-service/)         | The users and groups who registered the app                     |
| [`pod-watcher`](/reference/agent/pod-watcher-service/)             | Watch the inboxes and outboxes, and pass activities to handlers |
| [`timer`](/reference/agent/timer-service/)                         | Call actions at a given time                                    |
| `nodeinfo`                                                         | The NodeInfo document of the app                                |

### `agent`

Sign the requests of the app with its key, using [HTTP signatures](/architecture/authentication/#http-signature). The public key is published in the client ID document, with the ID `<client ID>#main-key`.

#### `fetch`

Fetch a URL with the signature of the agent.

| Parameter | Type               | Description                                                                                                                                                                                                                                                          |
| --------- | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `url`     | `String`           | URL to fetch                                                                                                                                                                                                                                                         |
| `method`  | `String`           | HTTP method. `GET` by default                                                                                                                                                                                                                                        |
| `headers` | `Object`           | Headers of the request                                                                                                                                                                                                                                               |
| `body`    | `String \| Object` | Body of the request. Objects are serialized in JSON                                                                                                                                                                                                                  |
| `webId`   | `String`           | WebID of the user on behalf of whom the app acts. The user must have registered the app                                                                                                                                                                              |
| `proxy`   | `Boolean`          | With a `webId`, the resources out of the WebID and the storage of the user are fetched through their proxy. `false` to fetch them directly, for example the ACLs and WAC groups of their Pod provider, on which the rights of the app are checked. `true` by default |

It returns `{ ok, status, headers, body }`. The body is parsed if it is JSON.

```ts
const { ok, body } = await ctx.call('agent.fetch', {
  url: resourceUri,
  headers: { Accept: 'application/ld+json' },
  webId
});
```

#### `getActor`

Return `{ storageUri, proxyUrl, inbox, outbox, locale }` for a WebID, kept in cache for 10 minutes.

| Parameter | Type     | Description              |
| --------- | -------- | ------------------------ |
| `webId`   | `String` | WebID of a user or group |

#### `getClientId`

Return the client ID of the app, which is also the ID of the agent.

#### `getPublicKey`

Return the public key of the agent, in PEM format.

### `client-documents`

Generate the client ID document and the access needs from the manifest, with [`@activitypods/app-manifest`](/reference/frontend/app-manifest/). The manifest is read again on every request, so it can be changed without restarting.

If the app has an [`AppSettingsService`](#appsettingsservice), its name, description and icon replace those of the manifest. If it has an [`AppStorageService`](#appstorageservice), the access needs of its storage target the collective storage.

#### `get`

| Parameter | Type     | Description                                                    |
| --------- | -------- | -------------------------------------------------------------- |
| `path`    | `String` | Path of the document: `app.json`, or a file of `access-needs/` |

It returns the document, or `null` if it doesn't exist.

#### `getStorageShapeTrees`

Return the shape trees of the access needs of the manifest.

| Parameter    | Type     | Description                                                               |
| ------------ | -------- | ------------------------------------------------------------------------- |
| `storageKey` | `String` | Key of the access needs in the manifest. Without it, all keys but `@user` |

### `api`

The [moleculer-web](https://moleculer.services/docs/0.14/moleculer-web.html) gateway, mounted on the Express server. It exposes no route by default: the services add theirs with the `api.addRoute` action, under `/api/`.

```ts
const MyService = {
  name: 'my-service',
  dependencies: ['api'],
  async started() {
    await this.broker.call('api.addRoute', {
      route: {
        name: 'my-service',
        path: '/api/my-service',
        mappingPolicy: 'restrict',
        bodyParsers: { json: true },
        aliases: { 'GET /': 'my-service.list' }
      }
    });
  },
  actions: {
    list() {
      return [];
    }
  }
};
```

## Optional services

These services must be added to the `servicesDir` of the app, as mixins.

### `AppSettingsService`

Let the admins change the name and description of the app, which override those of the manifest. They are shown in the client ID document, and to the users with [`useAppSettings`](/reference/frontend/refine-hooks/#useappsettings).

```ts
// services/app-settings.service.ts
import { AppSettingsService } from '@activitypods/agent';

export default {
  name: 'app-settings',
  mixins: [AppSettingsService]
};
```

#### Routes

| Route               | Action   | Description                                                                                    |
| ------------------- | -------- | ---------------------------------------------------------------------------------------------- |
| `GET /api/settings` | `get`    | `{ name, description, thumbnail }`                                                             |
| `PUT /api/settings` | `update` | Change the `name` and the `description`. A `null` description restores the one of the manifest |

The `PUT` route requires the token of the user in the `Authorization` header.

#### Actions

| Action   | Description                                                                                |
| -------- | ------------------------------------------------------------------------------------------ |
| `get`    | Return the settings                                                                        |
| `update` | Check the rights of the user with the `checkAdmin` method, then change the settings        |
| `set`    | Replace the settings, without checking any right. Not exposed: for the other services only |

#### Methods

| Method       | Description                                                                                                                                                                |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `checkAdmin` | Throw an error if the user is not an admin. With an `AppStorageService`, the admins are those of the group. Otherwise, the settings can't be changed: override this method |

### `AppStorageService`

Dedicate the app to a collective storage, chosen by its first admin on the [configuration page](/reference/frontend/refine-antd/#appstorageconfigurepage). The members of the group then use the app with the data of the group.

```ts
// services/app-storage.service.ts
import { AppStorageService } from '@activitypods/agent';

export default {
  name: 'app-storage',
  mixins: [AppStorageService],
  settings: {
    storageKey: 'organization'
  },
  methods: {
    async onConfigured(ctx, { storageWebId, storageUri }) {
      // Create the default data of the app
    }
  }
};
```

It requires an `AppSettingsService`: the name and icon of the app default to those of the group.

#### Settings

| Setting      | Type     | Default                | Description                                                        |
| ------------ | -------- | ---------------------- | ------------------------------------------------------------------ |
| `storageKey` | `String` | **required**           | Key of the access needs of the collective storage, in the manifest |
| `dataDir`    | `String` | `dataDir` of the agent | Where the configuration is kept                                    |

#### Routes

| Route                                     | Action      | Description                                                                                    |
| ----------------------------------------- | ----------- | ---------------------------------------------------------------------------------------------- |
| `GET /api/app-storage/status`             | `status`    | The status of the app. With `?refresh`, the rights on the storage are checked again            |
| `POST /api/app-storage/configure/storage` | `prepare`   | Choose the storage `{ storageWebId, name?, description? }`, before the app is registered on it |
| `POST /api/app-storage/configure`         | `configure` | Finish the configuration `{ storageWebId }`, once the app is registered on the storage         |

The configuration routes are refused once the app is configured.

#### Status

| Property         | Type      | Description                                                                                     |
| ---------------- | --------- | ----------------------------------------------------------------------------------------------- |
| `configured`     | `Boolean` | `true` once the storage has been chosen                                                         |
| `storageWebId`   | `String`  | WebID of the group                                                                              |
| `requireLogin`   | `Boolean` | `true` if none of the data of the app is public. Then, only the members of the group can use it |
| `publicProfiles` | `Boolean` | `true` if the profiles of the group are public                                                  |

The public data is checked with anonymous requests on the containers of the storage, and kept in cache for one minute.

#### Actions

| Action        | Description                                                                                                                          |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `status`      | Return the status                                                                                                                    |
| `checkAdmin`  | Throw an error if the user with the given `authorization` header can't manage the roles of the group, as checked by its Pod provider |
| `getStorages` | The storages targeted by the access needs, by key. Used by the `client-documents` service                                            |
| `prepare`     | Keep the chosen storage, and set the name, description and icon of the app                                                           |
| `configure`   | Check that the app is registered on the storage, call `onConfigured`, then write the configuration                                   |

#### Methods

| Method         | Description                                                                                                                                    |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `onConfigured` | Called with `{ storageWebId, storageUri }` before the configuration is written. Override it to create data. An error cancels the configuration |

## `PodFetcherMixin`

Methods to read the Pods with the signature of the agent, used by `AppStorageService`, `pod-containers` and `registrations`.

| Method                                         | Description                                                                                         |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `fetchStorage(webId)`                          | Fetch the WebID of a user or group, without signature                                               |
| `fetchGroup(groupWebId)`                       | Fetch the WebID of a group. Throw an error if it is not a group                                     |
| `getJson(ctx, url)`                            | Fetch a JSON-LD resource with the signature of the agent                                            |
| `findRegistrationUri(ctx, storage)`            | URI of the registration of the app on the storage, given by its authorization agent, or `undefined` |
| `getContainerUri(ctx, podWebId, shapeTreeUri)` | URI of the container of this shape tree, given by the access grants of the app                      |

The `arrayOf` function is also exported.

## `signedFetch`

The function used by the `agent` service, to sign requests outside of a service.

```ts
import { signedFetch } from '@activitypods/agent';

const res = await signedFetch(url, { method: 'GET', onBehalfOf: webId }, { keyId, privateKeyPem });
```

The `Host`, `Date`, `Digest` (if there is a body) and `On-Behalf-Of` headers are signed. It returns a `Response`.

## `verifySignature`

Check the HTTP signature of a request received by the app, as done for its inbox. It returns the URI of the signer, or throws an error.

```ts
import { verifySignature } from '@activitypods/agent';

const actorUri = await verifySignature({ method: req.method, path: req.originalUrl, headers: req.headers, body });
```

The `(request-target)`, `Host`, `Date` and `Digest` (if there is a body) headers must be signed. The date must be within one hour.
