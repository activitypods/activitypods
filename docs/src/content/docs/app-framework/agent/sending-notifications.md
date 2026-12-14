---
title: Sending notifications
sidebar:
  order: 4
---

Notifications are an important part of social applications. If you have no way to help the users remind of the application, there are great chances that they will forget about them ! So, contrary to Solid Pod, we include a simple way to send notifications.

For now, notifications are automatically translated to emails. In the future, we will support web push notifications. But all this will be managed by the Pod provider so you don't need to worry about this.

## Message format

The agent posts the notifications in the inbox of the users, signed with its key:

```json
{
  "@context": ["https://www.w3.org/ns/activitystreams", { "apods": "http://activitypods.org/ns/core#" }],
  "type": ["Note", "apods:Notification"],
  "actor": "https://welcometomyplace.org/app.json",
  "to": "https://mypod.store/alice",
  "name": "Alice invites you to an event: my birthday party !",
  "content": "I'm very happy to invite you to my world-famous birthday party !",
  "url": [
    {
      "type": "Link",
      "name": "View",
      "href": "https://welcometomyplace.org/events/{eventUri}"
    }
  ],
  "context": "https://mypod.store/alice/data/{uuid}"
}
```

The `actor` is the client ID of the app. The users receive the notifications even if they haven't registered the app, for example when a resource is shared with them.

The `context` will be an important way to avoid multiple applications to send notifications for the same activity.

## Using the `pod-notifications` service

```ts
await ctx.call('pod-notifications.send', {
  template: {
    title: {
      en: `{{emitterProfile.vcard:given-name}} invites you to an event "{{activity.object.name}}"`,
      fr: `{{emitterProfile.vcard:given-name}} vous invite à une rencontre "{{activity.object.name}}"`
    },
    content: '{{activity.object.content}}',
    actions: [
      {
        caption: {
          en: 'View',
          fr: 'Voir'
        },
        link: '/events/{{encodeUri activity.object.id}}'
      }
    ]
  },
  activity,
  context: activity.object.id,
  recipientUri: webId
});
```

The template is translated in the language of the recipient (`schema:knowsLanguage` on the WebID), with English as fallback, and rendered with [Handlebars](https://handlebarsjs.com). It receives:

- `activity`: the activity that you provided
- `emitter`: the actor of the activity
- `emitterProfile`: the profile of the actor (if available)
- Any other parameters that you pass to the `send` action.

Relative links are based on the URL of the app. The `encodeUri` helper encodes URIs (see the example above).

Without a template, pass `title`, `content` and `actions` directly.

The notification is sent in the background. If the Pod provider can't be reached, it is tried again during about a day.
