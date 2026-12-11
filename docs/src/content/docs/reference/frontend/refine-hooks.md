---
title: '@activitypods/refine-hooks'
sidebar:
  order: 1
---

React hooks to use inside a `<Refine>` component configured with the [auth provider](/reference/frontend/refine-providers/#authprovider) of `@activitypods/refine-providers`. They require `@refinedev/core` 5 and `@tanstack/react-query` 5.

## `useAuthProvider`

Return the auth provider given to Refine, with its [additional methods](/reference/frontend/refine-providers/#additional-methods). It throws an error if it wasn't created with `@activitypods/refine-providers`.

```ts
const session = useAuthProvider().getSession();
```

## `useDataProviderConfig`

Return the options given to the data provider (`resources`, `storages`, `jsonContext`...).

```ts
const { resources, storages } = useDataProviderConfig();
```

## `useGroupMembership`

Membership of the logged user in a group, with the activities to join it, cancel a request or leave it. Once the user is a member, the app is sent to the authorization agent if it cannot access the data of the group yet. See [`JoinGroupButton`](/reference/frontend/refine-antd/#joingroupbutton) for a ready-made button.

```ts
const { status, join, cancelRequest, leave } = useGroupMembership(groupWebId);
```

### Return value

| Property            | Type       | Description                                                                                                                                                                                |
| ------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `status`            | `String`   | `member`, `requested` (a request is waiting for the admins), `invited`, `can-join` (open group), `can-request` (moderated group) or `closed` (by invitation only). Undefined while loading |
| `membership`        | `Object`   | Join policy, roles and special rights of the user, pending request and invitation                                                                                                          |
| `isLoading`         | `Boolean`  | `true` during the first fetch                                                                                                                                                              |
| `isWaiting`         | `Boolean`  | `true` while waiting for the group to answer an activity                                                                                                                                   |
| `joined`            | `Boolean`  | `true` once the user just became a member and the app can access the data of the group                                                                                                     |
| `acknowledgeJoined` | `Function` | Reset `joined`, e.g. once a notification has been shown                                                                                                                                    |
| `join`              | `Function` | Send a `Join` activity, with an optional message for the admins. Also accepts an invitation                                                                                                |
| `cancelRequest`     | `Function` | Undo the pending `Join` activity                                                                                                                                                           |
| `leave`             | `Function` | Send a `Leave` activity. The last owner of a group cannot leave it                                                                                                                         |

## `useCollection`

Fetch an ActivityPub collection. See [Inbox & outbox](/app-framework/frontend/inbox-and-outbox/#reading-collections) for an example.

```ts
const { items, hasNextPage, fetchNextPage } = useCollection(predicateOrUri);
```

### Parameters

| Parameter        | Type     | Description                                                                                                                      |
| ---------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `predicateOrUri` | `String` | URI of the collection, or a predicate of the user's WebID such as `inbox` or `apods:contacts`. Nothing is fetched if it is empty |

### Return value

| Property             | Type       | Description                                                                |
| -------------------- | ---------- | -------------------------------------------------------------------------- |
| `items`              | `Array`    | Items of the pages fetched so far: URIs, or objects for the embedded items |
| `url`                | `String`   | URI of the collection                                                      |
| `isLoading`          | `Boolean`  | `true` during the first fetch                                              |
| `isSuccess`          | `Boolean`  | `true` when the collection has been fetched                                |
| `error`              | `Error`    | The error of the last fetch. Requests are not retried                      |
| `refetch`            | `Function` | Fetch the collection again                                                 |
| `hasNextPage`        | `Boolean`  | `true` if there are more pages                                             |
| `fetchNextPage`      | `Function` | Fetch the next page                                                        |
| `isFetchingNextPage` | `Boolean`  | `true` during the fetch of the next page                                   |
| `addItem`            | `Function` | Add an item at the beginning of the list, without any request              |
| `removeItem`         | `Function` | Remove an item from the list, without any request                          |

## `useOutbox`

Post activities to the user's outbox. See [Inbox & outbox](/app-framework/frontend/inbox-and-outbox/#posting-to-the-outbox) for an example.

```ts
const { post, url, owner } = useOutbox({ jsonContext });
```

### Parameters

| Parameter     | Type  | Default                  | Description                       |
| ------------- | ----- | ------------------------ | --------------------------------- |
| `jsonContext` | `Any` | ActivityStreams' context | JSON-LD context of the activities |

### Return value

| Property | Type       | Description                                                                                   |
| -------- | ---------- | --------------------------------------------------------------------------------------------- |
| `post`   | `Function` | Post the given activity and return its URI. It throws an error if the outbox is not known yet |
| `url`    | `String`   | URI of the outbox                                                                             |
| `owner`  | `String`   | WebID of the user                                                                             |

## `useLoginFlow`

The logic of the login page, to build it with another UI library. It must be used on the `redirectUri` route of the auth provider.

```ts
const { isProcessing, error, podProviders, login, backToLogin } = useLoginFlow(options);
```

### Options

| Property             | Type     | Default | Description                                                                                 |
| -------------------- | -------- | ------- | ------------------------------------------------------------------------------------------- |
| `defaultPodProvider` | `String` |         | Offer only this Pod provider                                                                |
| `customPodProviders` | `Array`  |         | The Pod providers to offer, as `{ 'apods:baseUrl': string, 'apods:area'?: string }` objects |
| `redirect`           | `String` | `/`     | Where to go once logged in                                                                  |

Without any of the first two options, the hook fetches the [public Pod providers](https://activitypods.org/data/pod-providers) matching the current locale.

### Return value

| Property       | Type       | Description                                                                    |
| -------------- | ---------- | ------------------------------------------------------------------------------ |
| `isProcessing` | `Boolean`  | `true` while the OIDC flow is being completed. Display a loader or the `error` |
| `error`        | `String`   | The error to display                                                           |
| `podProviders` | `Array`    | The Pod providers to offer                                                     |
| `login`        | `Function` | Redirect to the given Pod provider                                             |
| `backToLogin`  | `Function` | Go back to the list of Pod providers                                           |

### Search params

| Param              | Description                                                                |
| ------------------ | -------------------------------------------------------------------------- |
| `?signup`          | Go through the signup form of the Pod provider when logging in             |
| `?iss=<url>`       | Log in directly to this Pod provider                                       |
| `?logout`          | Log out the user                                                           |
| `?redirect=<path>` | Where to go once logged in. It takes precedence over the `redirect` option |
| `?code`            | Complete the OIDC flow. Added by the Pod provider                          |
| `?register_app`    | Check that the app is registered. Added by the hook                        |

## `useBackgroundChecks`

Check the app status while the user is logged in, to build your own version of the [`BackgroundChecks`](/reference/frontend/refine-antd/#backgroundchecks) component. Checks are done regularly and whenever the tab becomes visible again.

```ts
const { isLoggedOut, isChecked, error, retry } = useBackgroundChecks({ listeningTo, checkInterval });
```

If the app is not registered or if its access needs changed, the user is redirected to the authorization screen of the Pod provider. When they come back, the hook returns to the page they were on.

### Options

| Property        | Type              | Default  | Description                                                             |
| --------------- | ----------------- | -------- | ----------------------------------------------------------------------- |
| `listeningTo`   | `Array`           | `[]`     | URIs on which the app backend must have a webhook channel               |
| `checkInterval` | `Number \| false` | `120000` | Interval in ms between checks. With `false`, there is no periodic check |

### Return value

| Property      | Type       | Description                                                                                        |
| ------------- | ---------- | -------------------------------------------------------------------------------------------------- |
| `isLoggedOut` | `Boolean`  | `true` if the user is not logged in                                                                |
| `isChecked`   | `Boolean`  | `true` once a check has succeeded                                                                  |
| `error`       | `String`   | The error to display if the backend is offline, doesn't listen to the URIs, or if the check failed |
| `retry`       | `Function` | Check again                                                                                        |

## `useResourceRedirect`

Handle the links coming from the data browser of the Pod provider. The boilerplate uses it on the `/r` route, which is advertised as the `resource_url` in its [nodeinfo](https://github.com/activitypods/app-boilerplate/blob/master/backend/services/core/nodeinfo.service.js).

```ts
useResourceRedirect({ resources, jsonContext });
```

### Parameters

| Parameter     | Type     | Default                  | Description                             |
| ------------- | -------- | ------------------------ | --------------------------------------- |
| `resources`   | `Object` | **required**             | The same value as for the data provider |
| `jsonContext` | `Any`    | ActivityStreams' context | The same value as for the data provider |

### Search params

The hook finds the Refine resource matching the `type` param, then redirects:

| Params                             | Redirects to                  |
| ---------------------------------- | ----------------------------- |
| `?type=<type>&uri=<uri>`           | The show page of the resource |
| `?type=<type>&uri=<uri>&mode=edit` | The edit page of the resource |
| `?type=<type>`                     | The list page of the resource |
| Unknown or missing type            | The homepage                  |

## `useAccessNeed`

The access need declared by the app for a resource in the Pod of the logged-in user, and whether the user granted it. Use it to offer an optional access need.

```tsx
const { accessNeed, isGranted, requestAccess } = useAccessNeed('profiles');

if (accessNeed && !isGranted) return <Button onClick={requestAccess}>Share my profile</Button>;
```

### Parameters

| Parameter  | Type     | Description                   |
| ---------- | -------- | ----------------------------- |
| `resource` | `String` | Resource of the data provider |

### Return value

| Property        | Type       | Description                                                                                                                                              |
| --------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `accessNeed`    | `Object`   | The access need, as read in the client ID document. Undefined if the app has declared none for this resource                                             |
| `isGranted`     | `Boolean`  | `true` if the user granted it                                                                                                                            |
| `selectedId`    | `String`   | With `singleInstance`, the resource chosen by the user                                                                                                   |
| `isLoading`     | `Boolean`  | `true` during the first fetch                                                                                                                            |
| `requestAccess` | `Function` | Send the user to their authorization agent to grant the access need. With `singleInstance`, they choose the resource. They come back to the current page |

The value is fetched again when the access grants of the app change.

## `useAccessControlRefresh`

Check the rights of the [`accessControlProvider`](/reference/frontend/refine-providers/#accesscontrolprovider) again when the access grants of the app change, for example after the user granted an access need or joined a group. Call it once, in the layout of the app.

```ts
useAccessControlRefresh();
```

It invalidates the React Query queries whose key starts with `access`, such as those of `useCan`.

## Collective storage of the app

These hooks work with the [`AppStorageService`](/reference/backend/agent/#appstorageservice) and the [`AppSettingsService`](/reference/backend/agent/#appsettingsservice) of `@activitypods/agent`, for apps dedicated to the storage of a group.

Except `useAppStorageAccess`, they don't need Refine, and can be imported from `@activitypods/refine-hooks/app-storage` to be used outside of it, for example to load the status before the providers are created.

### `useAppStorageStatus`

Load the [status](/reference/backend/agent/#status) of the app from the backend, to be given to `AppStorageStatusContext`. Use `useAppStorageStatusContext` to read it in the components.

```tsx
const { status, setStatus, error } = useAppStorageStatus();

return (
  <AppStorageStatusContext.Provider value={{ status, setStatus }}>
    {status ? <App status={status} /> : <Spin />}
  </AppStorageStatusContext.Provider>
);
```

| Property    | Type       | Description                                                                           |
| ----------- | ---------- | ------------------------------------------------------------------------------------- |
| `status`    | `Object`   | `{ configured, storageWebId, requireLogin, publicProfiles }`. Undefined while loading |
| `setStatus` | `Function` | Replace the status                                                                    |
| `error`     | `Error`    | The error of the request                                                              |

### `useRefreshAppStorageStatus`

Return a function to load the status again. With `true`, the backend checks the rights on the storage again, for example when the user comes back from the Pod provider where they may have changed them. It must be used inside `AppStorageStatusContext`.

```ts
const refreshStatus = useRefreshAppStorageStatus();
await refreshStatus(true);
```

### `useAppStorageAccess`

Whether the logged-in user can use the app. If its data is not public (`requireLogin`), only the members of the group can.

```ts
const access = useAppStorageAccess(status);
```

| Value        | Description                                                 |
| ------------ | ----------------------------------------------------------- |
| `loading`    | The identity or the membership of the user is being fetched |
| `granted`    | The data is public, or the user is a member of the group    |
| `login`      | The user must log in                                        |
| `membership` | The user is logged in, but is not a member of the group     |

Display [`AppStorageAccessScreen`](/reference/frontend/refine-antd/#appstorageaccessscreen) if it is not `granted`.

### `useAppSettings`

Load the name, description and icon chosen by the admins, to be given to `AppSettingsContext`. Use `useAppSettingsContext` to read them in the components.

```ts
const { settings, setSettings, error } = useAppSettings();
const appName = settings?.name ?? manifest.name;
```

| Property      | Type       | Description                                                                                       |
| ------------- | ---------- | ------------------------------------------------------------------------------------------------- |
| `settings`    | `Object`   | `{ name, description, thumbnail }`. Each property is undefined if the one of the manifest applies |
| `setSettings` | `Function` | Replace the settings, for example once they have been saved                                       |
| `error`       | `Error`    | The error of the request                                                                          |

### `useAppStorageConfiguration`

The logic of the configuration page, to build it with another UI library. See [`AppStorageConfigurePage`](/reference/frontend/refine-antd/#appstorageconfigurepage) for the steps.

```ts
const { step, login, chooseStorage, finish } = useAppStorageConfiguration({ authProvider });
```

#### Options

| Property       | Type     | Default             | Description                                                    |
| -------------- | -------- | ------------------- | -------------------------------------------------------------- |
| `authProvider` | `Object` | **required**        | The auth provider of `@activitypods/refine-providers`          |
| `groupType`    | `String` | `foaf:Organization` | Type of the group, if the user creates one on the Pod provider |
| `path`         | `String` | `/configure`        | Path of the configuration page                                 |

#### Return value

| Property        | Type       | Description                                                                                                                                                    |
| --------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `step`          | `String`   | `podProvider`, `storage` or `settings`                                                                                                                         |
| `session`       | `Object`   | The session of the logged-in user                                                                                                                              |
| `settings`      | `Object`   | At the `settings` step, the name, description and icon proposed for the app                                                                                    |
| `isProcessing`  | `Boolean`  | `true` while a request is pending or the user is being redirected                                                                                              |
| `error`         | `String`   | The error to display                                                                                                                                           |
| `rejected`      | `Boolean`  | `true` if the user refused to register the app on the storage                                                                                                  |
| `login`         | `Function` | Log in on the given Pod provider                                                                                                                               |
| `signup`        | `Function` | Create an account on the given Pod provider                                                                                                                    |
| `chooseStorage` | `Function` | Go to the Pod provider to choose a group, or to create one. The app is then registered on it                                                                   |
| `switchAccount` | `Function` | Log out, to log in with another account                                                                                                                        |
| `finish`        | `Function` | Save the `name` and `description`, finish the configuration and register the app on the Pod of the user. A `null` description restores the one of the manifest |
| `startOver`     | `Function` | Forget the chosen storage and go back to the first step                                                                                                        |

#### Search params

| Param          | Description                                                     |
| -------------- | --------------------------------------------------------------- |
| `?group=<uri>` | The group chosen on the Pod provider. Added by the Pod provider |
| `?registered`  | The app has been registered on the group                        |
| `?rejected`    | The user refused to register the app                            |

The last two are added by [`AppStorageLoginCallbackPage`](/reference/frontend/refine-antd/#appstoragelogincallbackpage). The chosen group is kept in the local storage until the end of the configuration.

## Translations

The hooks translate their errors with the `i18nProvider` given to Refine. They give no default text: merge the messages of [`@activitypods/refine-antd`](/reference/frontend/refine-antd/#translations) with those of your app, or provide these keys yourself:

| Key                                  | English text                             |
| ------------------------------------ | ---------------------------------------- |
| `apods.login.podProvidersNotLoaded`  | Unable to load the list of Pod providers |
| `apods.error.app_offline`            | The app backend is offline               |
| `apods.error.app_not_listening`      | The app is not listening to `{{uri}}`    |
| `apods.error.app_status_unavailable` | Unable to check app status               |
