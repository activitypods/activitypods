---
title: Authorization
sidebar:
  order: 4
---

## Access grants

**Updated in:** `activitypods@2.4`

The rights given to applications, to other users and to roles are described by [SAI](/architecture/application-interoperability/) access grants, which the Pod provider checks directly on every request. They are not converted to WAC permissions.

The available modes are `acl:Read`, `acl:Create`, `acl:Update`, `acl:Delete` and `acl:Control`. Some of them can be limited to the resources created by the user, with the [`creatorAccessMode`](/reference/frontend/app-manifest/#access-needs) of the access need.

The owner of a Pod, and the owners of a group, have all the rights on its data.

## Web Access Control (WAC)

We support the full [WAC specification](https://solid.github.io/web-access-control-spec/), except the `WAC-Allow` header [#837](https://github.com/assemblee-virtuelle/semapps/issues/837)

WAC permissions are used besides the access grants, for the cases they don't cover: the rights on collections, public resources, and the permissions set by applications with the `acl:Control` mode.

### WAC groups

Besides the groups created by applications, the Pod provider creates the following groups:

| Group                                | Members                                       | Permissions                                      |
| ------------------------------------ | --------------------------------------------- | ------------------------------------------------ |
| `/_groups/alice/data/.../announces`  | Actors with whom the resource has been shared | Read the resource and the profile of its creator |
| `/_groups/alice/data/.../announcers` | Actors who were allowed to share the resource | Read the `apods:announces` collection            |

Alice's private profile is shared with her contacts through an access grant given to their role.

## Access Control Policy

We do not support yet the [ACP specification](https://solid.github.io/authorization-panel/acp-specification/).

## Capabilities with Verifiable Credentials

**Added in:** `activitypods@2.2`

Users can issue capabilities as Verifiable Credentials, to give read access to some resources, or to allow certain types of activities to be sent to them. The contact links of the Pod provider frontend work this way. See [Verifiable Credentials](/architecture/verifiable-credentials/#capabilities).
