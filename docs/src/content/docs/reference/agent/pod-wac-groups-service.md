---
title: pod-wac-groups
---

Create and change WAC groups in the Pods, to give rights to several users at once with [`pod-permissions`](/reference/agent/pod-permissions-service/). Created by [`startAgent`](/reference/agent/agent/).

The app needs the `apods:CreateWacGroup` special right.

All actions accept a `webId` parameter: the WebID of the user on behalf of whom the requests are made. The groups are those of the Pod given by the `podWebId` parameter (by default, `webId`).

A group is given by its URI (`groupUri`) or by the slug given on creation (`groupSlug`).

## Actions

### `create`

| Parameter   | Type     | Description                                                             |
| ----------- | -------- | ----------------------------------------------------------------------- |
| `groupSlug` | `String` | Name of the group, turned into a slug                                   |
| `groupUri`  | `String` | URI of the group, instead of `groupSlug`. It must be a group of the Pod |
| `podWebId`  | `String` | Pod where the group is created                                          |
| `webId`     | `String` | WebID of the user                                                       |

Returns the URI of the group.

### `get`

Return the URIs of the members of a group.

| Parameter                 | Type     | Description       |
| ------------------------- | -------- | ----------------- |
| `groupUri` or `groupSlug` | `String` | The group         |
| `podWebId`                | `String` | Pod of the group  |
| `webId`                   | `String` | WebID of the user |

### `list`

Return the URIs of the groups of a Pod.

| Parameter  | Type     | Description       |
| ---------- | -------- | ----------------- |
| `podWebId` | `String` | The Pod           |
| `webId`    | `String` | WebID of the user |

### `addMember` and `removeMember`

| Parameter                 | Type     | Description         |
| ------------------------- | -------- | ------------------- |
| `groupUri` or `groupSlug` | `String` | The group           |
| `memberUri`               | `String` | WebID of the member |
| `podWebId`                | `String` | Pod of the group    |
| `webId`                   | `String` | WebID of the user   |

### `delete`

Same parameters as `get`.

### `getUriFromCollectionUri`

Return the URI of the group with the same path as a collection, under `/_groups`. For example, `https://mypod.store/alice/data/as/collection/xyz` gives `https://mypod.store/_groups/alice/data/as/collection/xyz`. Used by the [`createWacGroup`](/reference/agent/mixins/#podcollectionshandlermixin) setting.

| Parameter       | Type     | Description    |
| --------------- | -------- | -------------- |
| `collectionUri` | `String` | The collection |

```ts
const groupUri = await ctx.call('pod-wac-groups.create', { groupSlug: 'attendees', webId });
await ctx.call('pod-wac-groups.addMember', { groupUri, memberUri: bobWebId, webId });
await ctx.call('pod-permissions.add', {
  uri: eventUri,
  agentUri: groupUri,
  agentPredicate: 'acl:agentGroup',
  mode: 'acl:Read',
  webId
});
```
