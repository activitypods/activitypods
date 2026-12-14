---
title: registrations
---

The users and groups who registered the app, kept in `registrations.json`. Created by [`startAgent`](/reference/agent/agent/).

The Pod providers send `Create`, `Update` and `Delete` activities about the `interop:ApplicationRegistration` to the inbox of the agent, which is declared in the client ID document. The signature of the activities is checked, and the registration is fetched from the Pod to know its special rights.

## Events

| Event              | Emitted when                                  |
| ------------------ | --------------------------------------------- |
| `app.registered`   | A user or group registers the app             |
| `app.upgraded`     | A user or group changes the rights of the app |
| `app.unregistered` | A user or group removes the app               |

The events are emitted with the registration: `{ webId, registrationUri, specialRights, updatedAt }`.

## Actions

### `get`

Return the registration of a user or group, or `null`.

| Parameter | Type     | Description                |
| --------- | -------- | -------------------------- |
| `webId`   | `String` | WebID of the user or group |

### `list`

Return all registrations.

### `check`

Check on the Pod whether the user or group registered the app, and update the registration. Used for the registrations made before the agent had an inbox, or if an activity was lost. `app.upgraded` is not emitted.

| Parameter | Type     | Description                |
| --------- | -------- | -------------------------- |
| `webId`   | `String` | WebID of the user or group |
