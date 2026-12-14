---
title: pod-notifications
---

Send notifications to the users, who receive them by email. Created by [`startAgent`](/reference/agent/agent/). See [this page](/app-framework/agent/sending-notifications/) for usage examples.

## Settings

| Setting   | Type     | Description                                               |
| --------- | -------- | --------------------------------------------------------- |
| `helpers` | `Object` | Additional [Handlebars](https://handlebarsjs.com) helpers |

## Actions

### `send`

Send a notification in the background. If the Pod provider can't be reached, it is kept in `jobs.json` and tried again during about a day, also after a restart.

| Parameter      | Type     | Description                                                                                                |
| -------------- | -------- | ---------------------------------------------------------------------------------------------------------- |
| `recipientUri` | `String` | WebID of the recipient                                                                                     |
| `template`     | `Object` | Template rendered and translated in the language of the recipient (see below)                              |
| `title`        | `String` | Title of the notification, without template                                                                |
| `content`      | `String` | Content of the notification, without template                                                              |
| `actions`      | `Array`  | Links `{ caption, link }`, without template. Relative links are based on the URL of the app                |
| `activity`     | `Object` | Activity passed to the template. Its actor and their profile are fetched as `emitter` and `emitterProfile` |
| `context`      | `String` | Resource which the notification is about                                                                   |

Any other parameter is passed to the template.

#### Template

`{ title, content, actions }`, where every string may be replaced by an object with a string for each locale (`{ en: '…', fr: '…' }`). The locale of the recipient is used, otherwise English, otherwise the first one.

### `render`

Render a template, as done by `send`.

| Parameter  | Type     | Description              |
| ---------- | -------- | ------------------------ |
| `template` | `any`    | Template to render       |
| `params`   | `Object` | Parameters of Handlebars |
| `locale`   | `String` | `en` by default          |
