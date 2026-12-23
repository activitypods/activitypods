---
title: Contacts and sharing
---

Contacts and resources sharing are handled by the Pod provider, so that they work the same way across all applications. Your application only needs to read the contacts, and to post the right activities.

## Contacts

### Where are contacts stored ?

The contacts of a user are listed in the `apods:contacts` collection, attached to their WebID. When a contact is added, their profile is also cached in the user's Pod, in the same container as the user's own profile. Contacts can be organized by the user with [roles](#roles), which are managed through the Pod provider frontend.

To display the user's contacts, request read access to the corresponding shape tree:

```js
accessNeeds: {
  required: [
    {
      shapeTreeUri: 'https://shapes.activitypods.org/shapetrees/as/Profile',
      accessMode: 'acl:Read'
    }
  ];
}
```

On the frontend, you can then list the profiles of the contacts like any other resource:

```js
export default dataProvider({
  resources: {
    contacts: {
      shapeTreeUri: 'https://shapes.activitypods.org/shapetrees/as/Profile'
    }
  }
  // ...
});
```

Each profile includes a `describes` property with the WebID of the contact. Note that the user's own profile is in the same container.

On the backend, you can get the WebIDs of the contacts with the [`pod-collections`](/reference/agent/pod-collections-service/) service:

```ts
const actor = await ctx.call('pod-resources.get', {
  resourceUri: webId,
  jsonContext: ['https://www.w3.org/ns/activitystreams', { apods: 'http://activitypods.org/ns/core#' }],
  webId
});

const contactsUris = await ctx.call('pod-collections.getItems', {
  collectionUri: actor['apods:contacts'],
  webId
});
```

### Roles

Users can give roles to their contacts, for example "Family" or "Colleagues". All the contacts are in a default "Contacts" role.

To read them, ask for the `interop:ReadRoles` special right, then fetch the `/.account/<username>/roles` endpoint of the user's Pod provider:

```js
import { fetchWithSession } from '@activitypods/refine-providers';

const { json: roles } = await fetchWithSession(
  'https://mypod.store/.account/alice/roles',
  {},
  authProvider.getSession()
);
```

Each role has a `uri`, a `label` and the WebIDs of its `members`.

### Contact requests

Contact requests are made with the following activities:

| Activity                    | Effect                                                                                        |
| --------------------------- | --------------------------------------------------------------------------------------------- |
| `Offer` > `Add` > `Profile` | Sends a contact request, with the profile of the emitter. The recipient is notified by email. |
| `Accept` > `Offer`          | Both users are added to each other's contacts and can read each other's profile.              |
| `Reject` > `Offer`          | The request is rejected. Further requests from the same person will be rejected too.          |
| `Ignore` > `Offer`          | The request is removed, without notifying the emitter.                                        |
| `Remove` > `Person`         | Removes a contact. The `origin` must be the `apods:contacts` collection.                      |

The Pod provider frontend lets users send and answer contact requests. But if your application has the `apods:PostOutbox` special right, it can also send contact requests on behalf of the user. For example, after an event, [Welcome to my Place](https://welcometomyplace.org) suggests to the participants to connect with each other:

```js
await ctx.call('pod-outbox.post', {
  activity: {
    type: 'Offer',
    actor: aliceUri,
    object: {
      type: 'Add',
      object: aliceProfileUri
    },
    content: 'Following the event "Birthday party", you may add Alice to your network.',
    context: eventUri,
    target: bobUri,
    to: bobUri
  },
  webId: aliceUri
});
```

When a contact request with a `context` is accepted, the emitter is not notified.

### Contact links

Users can also create a contact link from the Pod provider frontend. Anyone who opens this link can see the user's profile and, after logging in with their own Pod, send a contact request which will be accepted automatically. This is based on a [capability](/architecture/verifiable-credentials/#capabilities) and doesn't require anything from applications.

## Sharing resources

### Sharing with an `Announce` activity

To share a resource with some actors, post an `Announce` activity to the outbox of the creator of the resource:

```js
import { useOutbox } from '@activitypods/refine-hooks';

const outbox = useOutbox();

outbox.post({
  type: 'Announce',
  actor: outbox.owner,
  object: resourceUri,
  to: [bobUri, craigUri]
});
```

When the Pod provider receives this activity, it:

- Gives the recipients read access to the resource, as well as to the profile of its creator.
- Adds them to the `apods:announces` collection, which is attached to the resource. You can use it to display the list of persons with whom the resource has been shared.
- Stores a copy of the resource in the recipients' Pods, in the container of its type. So if Bob uses the same application, the shared events will appear in his events list, along with his own events.
- Gives [delegated access grants](/key-concepts/#sharing-resources) to the applications of the recipients, so that they can read the original resource.

When the resource is updated or deleted, an `Update` or `Delete` activity is sent to all the recipients, so that their copy is kept up to date.

:::note
Public `Announce` activities (sent to `as:Public`) are not handled.
:::

### Allowing recipients to share the resource

The creator of the resource can allow the recipients to share it with their own contacts:

```js
outbox.post({
  type: 'Announce',
  actor: outbox.owner,
  object: resourceUri,
  to: bobUri,
  'interop:delegationAllowed': true,
  'interop:delegationLimit': 1
});
```

The recipients are then added to the `apods:announcers` collection, and they can post `Announce` activities for this resource from their own outbox. Only the creator of a resource can allow delegation.

### Letting users choose the recipients

There are two ways to let users choose with whom they share a resource.

#### In your application

If your application has access to the user's contacts, you can list them with the `contacts` resource declared above, and post an `Announce` activity for the selected ones. This requires the `apods:PostOutbox` special right.

The `apods:announces` collection tells you with whom the resource is already shared. Only the creator of the resource and the announcers can read it, so if `useCollection` returns an error, the user cannot share the resource.

```tsx
import { useGetIdentity, useList } from '@refinedev/core';
import { useCollection, useOutbox } from '@activitypods/refine-hooks';

export const ShareList = ({ record }) => {
  const { data: identity } = useGetIdentity();
  const { result: contacts } = useList({ resource: 'contacts', pagination: { mode: 'off' } });
  const { items: announces, error } = useCollection(record['apods:announces']);
  const outbox = useOutbox();

  if (error) return null;

  const share = actorUri =>
    outbox.post({
      type: 'Announce',
      actor: outbox.owner,
      object: record.id,
      to: actorUri
    });

  return (
    <ul>
      {contacts.data
        .filter(profile => profile.describes !== identity?.id)
        .map(profile => (
          <li key={profile.id}>
            {profile['vcard:given-name']}
            {!announces.includes(profile.describes) && <button onClick={() => share(profile.describes)}>Share</button>}
          </li>
        ))}
    </ul>
  );
};
```

You can also let users choose one of their [roles](#roles), and send the activity to its members.

#### On the Pod provider

You can also send the user to the share screen of their Pod provider, where they choose who can access the resource and with which rights (read, edit, share). This way, your application doesn't need to have access to the user's contacts. The [`ShareButton`](/reference/frontend/refine-antd/#sharebutton) component does it, and comes back to the current page afterwards:

```tsx
import { ShareButton } from '@activitypods/refine-antd';

<ShareButton clientId={clientId} resource="events" recordItemId={record.id} />;
```

If you don't pass `recordItemId`, the user will have the opportunity to share all data of this type.

```tsx
<ShareButton clientId={clientId} resource="events" />
```

The button is only shown if the [`accessControlProvider`](/reference/frontend/refine-providers/#accesscontrolprovider) allows the `share` action.

The `share` action is allowed:

- For a resource: if it is in the user's Pod, or if the access grant of the application allows to delegate it (`interop:delegationAllowed`). This is the case when it was shared with the user with the "share" right.
- For all the resources of a type: in the user's Pod, or in the Pod of a group if the user has the `interop:ManageAccess` right on it (usually owners and admins).

For the data of a group store, the share screen shows the roles and the members of the group. Members who were given the "share" right on a type of data can share its resources one by one.

### Reacting to shared resources

Since shared resources are stored in the recipients' containers, your application can tell them apart from the user's own resources by looking at the `dc:creator` property.

To react when a resource is shared, for example to notify the recipients, use the [`PodActivitiesHandlerMixin`](/app-framework/agent/listening-to-inbox-and-outbox/#handling-activities). This requires the `apods:ReadOutbox` special right.

```ts
import { PodActivitiesHandlerMixin } from '@activitypods/agent';

export default {
  name: 'invitation',
  mixins: [PodActivitiesHandlerMixin],
  activities: {
    invite: {
      match: {
        type: 'Announce',
        object: {
          type: 'Event'
        }
      },
      async onEmit(ctx, activity) {
        for (const recipientUri of [].concat(activity.to)) {
          await ctx.call('pod-notifications.send', {
            template: {
              title: {
                en: `{{{emitterProfile.vcard:given-name}}} invites you to an event "{{{activity.object.name}}}"`
              }
            },
            activity,
            context: activity.object.id,
            recipientUri
          });
        }
      }
    }
  }
};
```

The notification is sent to the recipients directly, so that they receive it even if they haven't installed the application yet. See [Sending notifications](/app-framework/agent/sending-notifications/).

### Limitations

- An activity cannot be used to stop sharing a resource. The user must remove the access on the [share screen](#on-the-pod-provider) of their Pod provider.
- Collections attached to a resource after it has been shared, such as `replies` or `likes`, are not added to the copies stored in the recipients' Pods. Their URIs are predictable (`<resourceUri>/replies`, `<resourceUri>/likes`), so you can compute them instead of reading them from the copy.
