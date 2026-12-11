---
title: '@activitypods/refine-antd'
sidebar:
  order: 2
---

[Ant Design](https://ant.design) components above the hooks of [`@activitypods/refine-hooks`](/reference/frontend/refine-hooks/). They require `antd` 5, `@ant-design/icons` 5 and `@refinedev/core` 5.

## `LoginPage`

Handle every step of the login. It must be mounted on the `redirectUri` route of the auth provider, outside of the authenticated routes. See the [auth provider](/app-framework/frontend/auth-provider/#login-page) page.

```tsx
<Route path="/login" element={<LoginPage />} />
```

### Props

| Prop                 | Type     | Default | Description                                                                                 |
| -------------------- | -------- | ------- | ------------------------------------------------------------------------------------------- |
| `defaultPodProvider` | `String` |         | Offer only this Pod provider                                                                |
| `customPodProviders` | `Array`  |         | The Pod providers to offer, as `{ 'apods:baseUrl': string, 'apods:area'?: string }` objects |
| `redirect`           | `String` | `/`     | Where to go once logged in                                                                  |
| `text`               | `String` |         | Text shown above the Pod providers                                                          |

The page handles the [search params](/reference/frontend/refine-hooks/#search-params) of `useLoginFlow`.

## `BackgroundChecks`

Check the app status while the user is logged in, and wrap the authenticated part of the app. See the [auth provider](/app-framework/frontend/auth-provider/#background-checks) page.

```tsx
<BackgroundChecks listeningTo={[inboxUri, outboxUri]}>{children}</BackgroundChecks>
```

Its children are displayed if the user is logged out, or once a check has succeeded. Before that, a loader is displayed. If there is an error, it is displayed with a button to check again and a button to log out.

When you use this component, pass `appStatusCheckInterval: false` to the auth provider.

### Props

| Prop            | Type              | Default  | Description                                                             |
| --------------- | ----------------- | -------- | ----------------------------------------------------------------------- |
| `listeningTo`   | `Array`           | `[]`     | URIs on which the app backend must have a webhook channel               |
| `checkInterval` | `Number \| false` | `120000` | Interval in ms between checks. With `false`, there is no periodic check |

## `ShareButton`

Open the share screen of the user's Pod provider, to choose who can access a resource, or all the resources of a type. The user then comes back to the current page. See [Sharing resources](/app-framework/contacts-and-sharing/#on-the-pod-provider).

```tsx
<ShareButton clientId={clientId} resource="events" recordItemId={record.id} />
```

The button is shown only if the [`accessControlProvider`](/reference/frontend/refine-providers/#accesscontrolprovider) allows the `share` action.

### Props

| Prop           | Type     | Default      | Description                                                                                                                                               |
| -------------- | -------- | ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `clientId`     | `String` | **required** | Client ID of the app, shown on the share screen                                                                                                           |
| `resource`     | `String` |              | Resource of the data provider                                                                                                                             |
| `recordItemId` | `String` |              | URI of the resource to share. Without it, all the resources are shared: those with the `shapeTreeUri` of the resource, in the storage where it is created |

The other props are passed to the Ant Design `Button`.

## `JoinGroupButton`

Join a group, ask to join it or accept its invitation, according to its join policy, using [`useGroupMembership`](/reference/frontend/refine-hooks/#usegroupmembership). Nothing is shown to its members, to anonymous users, and if the group can only be joined by invitation. A notification is shown once the user is a member.

```tsx
<JoinGroupButton groupWebId={groupWebId} />
```

### Props

| Prop         | Type     | Default      | Description        |
| ------------ | -------- | ------------ | ------------------ |
| `groupWebId` | `String` | **required** | WebID of the group |

The other props are passed to the Ant Design `Button`. On small screens, only the icon is shown.

## Collective storage of the app

These components work with the [`AppStorageService`](/reference/backend/agent/#appstorageservice) and the [`AppSettingsService`](/reference/backend/agent/#appsettingsservice) of `@activitypods/agent`, using the [hooks](/reference/frontend/refine-hooks/#collective-storage-of-the-app) of `@activitypods/refine-hooks`.

### `AppStorageConfigurePage`

Configure an app dedicated to the storage of a group. It must be mounted on its `path`, outside of the authenticated routes, while the app is not configured.

```tsx
<Route
  path="/configure"
  element={
    status.configured ? (
      <Navigate to="/" replace />
    ) : (
      <AppStorageConfigurePage defaultPodProvider="https://mypod.store" defaultDescription={manifest.description} />
    )
  }
/>
```

The page has three steps:

1. **Pod provider**: the first admin logs in on a Pod provider, or creates an account.
2. **Collective storage**: on the Pod provider, they choose a group they manage, or create one. Then they register the app on its storage.
3. **Settings**: they check the name and description of the app, which default to the name of the group and the description of the manifest. The icon is the one of the group.

The app is then registered on the Pod of the admin, and they are sent to the homepage.

#### Props

| Prop                 | Type     | Default             | Description                                                                                      |
| -------------------- | -------- | ------------------- | ------------------------------------------------------------------------------------------------ |
| `defaultPodProvider` | `String` | **required**        | URL of the Pod provider proposed at the first step. It can be changed                            |
| `defaultDescription` | `String` |                     | Description of the manifest. If it is not changed, it is not saved, so that it can be translated |
| `groupType`          | `String` | `foaf:Organization` | Type of the group, if the user creates one on the Pod provider                                   |
| `path`               | `String` | `/configure`        | Path of this page                                                                                |

### `AppStorageLoginCallbackPage`

Handle the returns from the Pod provider, in place of [`LoginPage`](#loginpage) when the URL has a `code` or `register_app` param.

```tsx
const LoginRoute = ({ status }) => {
  const params = new URLSearchParams(useLocation().search);
  return params.has('code') || params.has('register_app') ? (
    <AppStorageLoginCallbackPage configured={status.configured} storageWebId={status.storageWebId} />
  ) : (
    <LoginPage />
  );
};
```

| Params                          | Action                                                                                                                                              |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `?code`                         | Complete the login. Once the app is configured, it is registered on the Pod of the user, if it isn't already                                        |
| `?register_app`, not configured | Back from the registration on the storage: go to the [configuration page](#appstorageconfigurepage)                                                 |
| `?register_app`, configured     | Back from the share screen: [refresh the status](/reference/frontend/refine-hooks/#userefreshappstoragestatus), as the public data may have changed |

It must be used inside `AppStorageStatusContext`.

#### Props

| Prop           | Type      | Default      | Description                  |
| -------------- | --------- | ------------ | ---------------------------- |
| `configured`   | `Boolean` | **required** | `configured` of the status   |
| `storageWebId` | `String`  |              | `storageWebId` of the status |

### `AppStorageAccessScreen`

Displayed in place of the app when [`useAppStorageAccess`](/reference/frontend/refine-hooks/#useappstorageaccess) doesn't grant the access. It shows the name, icon and description of the app, and asks the user to log in, or to join the group with a [`JoinGroupButton`](#joingroupbutton). A message explains the join policy of the group.

```tsx
const access = useAppStorageAccess(status);

return access === 'granted' ? (
  <Outlet />
) : (
  <AppStorageAccessScreen
    access={access}
    status={status}
    settings={{ ...settings, name: settings.name ?? manifest.name }}
  />
);
```

#### Props

| Prop       | Type     | Default      | Description                                                                              |
| ---------- | -------- | ------------ | ---------------------------------------------------------------------------------------- |
| `access`   | `String` | **required** | The value returned by `useAppStorageAccess`                                              |
| `status`   | `Object` | **required** | The status of the app                                                                    |
| `settings` | `Object` | **required** | The settings of the app. The `name` is required: use the one of the manifest as fallback |

### `AppSettingsModal`

A modal to change the name and description of the app. The backend checks that the user is an admin of the group. The new settings are given to `AppSettingsContext`.

```tsx
<AppSettingsModal
  open={open}
  onClose={() => setOpen(false)}
  defaultName={manifest.name}
  defaultDescription={manifest.description}
/>
```

It must be used inside `AppSettingsContext` and the Ant Design [`App`](https://ant.design/components/app) component.

#### Props

| Prop                 | Type       | Default      | Description                                                                                      |
| -------------------- | ---------- | ------------ | ------------------------------------------------------------------------------------------------ |
| `open`               | `Boolean`  | **required** | Whether the modal is open                                                                        |
| `onClose`            | `Function` | **required** | Called when the modal is closed or the settings are saved                                        |
| `defaultName`        | `String`   | **required** | Name of the manifest, shown if none was chosen                                                   |
| `defaultDescription` | `String`   |              | Description of the manifest. If it is not changed, it is not saved, so that it can be translated |

## Translations

The components translate their texts with the `i18nProvider` given to Refine, without default texts. The package exports the messages of the components and of the [hooks](/reference/frontend/refine-hooks/#translations), in English and French, to be merged with those of your app:

```ts
import { englishMessages, frenchMessages, mergeMessages } from '@activitypods/refine-antd';
import en from './locales/en';
import fr from './locales/fr';

const messages = {
  en: mergeMessages(englishMessages, en),
  fr: mergeMessages(frenchMessages, fr)
};
```

`mergeMessages` merges the objects deeply, the last ones taking precedence, so you can change any text. All the keys are under `apods`. The components also use the `buttons.save`, `buttons.cancel`, `buttons.refresh` and `buttons.logout` keys of Refine.

:::note
Before version 2.4, the keys were `pages.login.*`, `groups.*` and `buttons.share`, with English default texts. They are now `apods.login.*`, `apods.groups.*` and `apods.share.button`.
:::
