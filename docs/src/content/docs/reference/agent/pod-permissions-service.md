---
title: pod-permissions
---

Read and change the [WAC](https://solidproject.org/TR/wac) permissions of a resource, for the cases which are not covered by the access needs of the app. Created by [`startAgent`](/reference/agent/agent/).

The app needs the `acl:Control` right on the resource. The permissions are written in the ACL document given by the `Link` header of the resource.

All actions accept a `webId` parameter: the WebID of the user on behalf of whom the requests are made. Without it, they are made in the name of the app.

## Actions

### `get`

Return the authorizations of a resource, in JSON-LD.

| Parameter | Type     | Description       |
| --------- | -------- | ----------------- |
| `uri`     | `String` | The resource      |
| `webId`   | `String` | WebID of the user |

### `add` and `remove`

Give or take away a right on a resource.

| Parameter        | Type     | Description                                                                               |
| ---------------- | -------- | ----------------------------------------------------------------------------------------- |
| `uri`            | `String` | The resource                                                                              |
| `agentUri`       | `String` | WebID of a user, URI of a [WAC group](/reference/agent/pod-wac-groups-service/), or class |
| `agentPredicate` | `String` | `acl:agent`, `acl:agentGroup` or `acl:agentClass`                                         |
| `mode`           | `String` | `acl:Read`, `acl:Append`, `acl:Write` or `acl:Control`                                    |
| `webId`          | `String` | WebID of the user                                                                         |

```ts
// Make an event public
await ctx.call('pod-permissions.add', {
  uri: eventUri,
  agentUri: 'foaf:Agent',
  agentPredicate: 'acl:agentClass',
  mode: 'acl:Read',
  webId
});
```
