---
title: Create your first social app
sidebar:
  order: 0
---

We created a boilerplate to help you quickly setup a social app in a local environment, and connect it with a local Pod provider. In just a few minutes, you should be able to play with your first ActivityPods-compatible app!

The boilerplate is an app to organize events. It has two parts:

- A **frontend**, which reads and writes data directly in the Pod of the logged user.
- An **agent**, which is the backend of the app. It acts on the user's Pod even when the app is closed, for example to register the participants of an event.

A simple app can also work [without a backend](/reference/frontend/app-manifest/#apps-without-a-backend), but the agent is light and needs no database, so we recommend to start with it.

## Requirements

- Git
- Makefile
- [Docker](https://docs.docker.com/engine/install/) (make sure you have the `docker-compose-plugin` installed)
- [NodeJS](https://nodejs.org) 24
- [Yarn](https://classic.yarnpkg.com/) 1

## Clone the boilerplate repository

First clone and initialize the [boilerplate repository](https://github.com/activitypods/app-boilerplate):

```bash
git clone https://github.com/activitypods/app-boilerplate.git # <optionally your app name>
cd app-boilerplate # <or your app name>

# Initialize new git repository
rm -rf .git
git init

# Create the local configuration
cp .env.example .env
```

The default values of the `.env` file are enough to follow this guide.

## Run the Pod provider

In order to locally run the boilerplate, you need a local Pod provider, because a remote Pod provider will not be able to interact with an app running on your machine.

Fortunately, we provide [Docker images](https://hub.docker.com/orgs/activitypods/repositories) to launch a local Pod provider in a single command:

```bash
make start
```

This will also launch the services needed by the Pod provider: [Oxigraph](https://github.com/oxigraph/oxigraph) (the triplestore used to store semantic data), Redis and Mailcatcher (which catches all outgoing emails). Your app doesn't use them directly.

:::caution
If you are on Windows, please note that you might have to enable host networking on your docker engine to get the pod provider backend expose its port.
:::

:::note
An alternative to creating a local Pod provider is to use a tunnel like [Ngrok](https://ngrok.com/), [zrok](https://zrok.io/) or [loophole](https://loophole.cloud/docs/guides/expose), so that your app is accessible from the web. In this case, set `PUBLIC_URL` to the URL of the tunnel in the `.env` file, and leave `VITE_POD_PROVIDER_URL` empty. Feel free to improve this guide if you chose this solution!
:::

## Create an account

If everything is running fine, you should be able to access your newly-created Pod provider at http://localhost:5000

![Home page of the local Pod provider](../../../assets/local-pod-provider.png)

The configuration of the Pod provider should be visible at http://localhost:3000/.well-known/config.js (this javascript file is loaded by its frontend at the very beginning).

You can go ahead and create an account.

:::note
If there is a problem, in particular if the second link is not working, look at the logs of the Pod provider with `make logs-activitypods`. You can also use `make attach-activitypods` to access its [Moleculer](https://moleculer.services/) CLI. Moleculer is the microservice framework that all ActivityPods services run on.
:::

## Launch the app

We recommend to launch the app outside of Docker, to avoid the usual problems we encounter in containerized environments. A single command launches both the agent and the frontend:

```bash
yarn install
yarn dev
```

You can now access the app at http://localhost:4000

:::caution
Vite also displays the URL of its own server (http://localhost:5173). Don't use it: the app must be opened through the agent, on port 4000.
:::

The description of the app, which is read by the Pod provider, is visible at http://localhost:4000/app.json

## Log in to the app

The login page only offers your local Pod provider, because it is set as the `VITE_POD_PROVIDER_URL` variable in the `.env` file. Public Pod providers would not be able to reach your local app.

Choose your local Pod provider: it will ask you to authorize the app to access your data, then redirect you to the app.

You can now create an event. It will be stored in your Pod. If you reload its page after a few seconds, you will see a button to join the event: it appears once the agent has attached a collection of attendees to it (see `agent/src/services/attendees.service.ts`).

## Play with the boilerplate

The changes you make to the code of the frontend are visible immediately. The agent restarts automatically when you change one of its files. If you add a new service, stop `yarn dev` and launch it again.

### The manifest

The `frontend/app-manifest.json` file contains the name of your app, its description, and the data it needs to access. This is the first file to edit to make the app yours. It is described in the [reference documentation](/reference/frontend/app-manifest/).

The name of the app also appears in `frontend/index.html` and `frontend/public/manifest.json`.

### The frontend

The frontend is built with [Refine](https://refine.dev/core/docs/) and [Ant Design](https://ant.design). Check their documentation to find what you can do, as well as the documentation of the [ActivityPods frontend packages](../../app-framework/frontend/introduction/). Here's where to start in the `frontend/src` directory:

| File or directory     | Content                                                                                                                                                                                                                                      |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `config/providers.ts` | The [auth provider](../../app-framework/frontend/auth-provider/), the [data provider](../../app-framework/frontend/data-provider/) and the live provider of `@activitypods/refine-providers`, and the shape tree of each resource of the app |
| `App.tsx`             | The Refine resources and their routes, and the `LoginPage` of `@activitypods/refine-antd`                                                                                                                                                    |
| `Layout.tsx`          | The layout of the app, wrapped in the `BackgroundChecks` component of `@activitypods/refine-antd`                                                                                                                                            |
| `resources/`          | The pages of each resource. `events/JoinButton.tsx` shows how to use the [`useOutbox` and `useCollection` hooks](../../app-framework/frontend/inbox-and-outbox/) of `@activitypods/refine-hooks`                                             |
| `i18n/`               | The translations of the interface                                                                                                                                                                                                            |

### The agent

The agent is built with [`@activitypods/agent`](../../app-framework/agent/introduction/). It loads all the services located in the `agent/src/services` directory:

| File                      | What it shows                                                                                                                                                                                                               |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `events.service.ts`       | [React to the changes](../../app-framework/agent/reading-and-writing-resources/) made on the events, and plan an action when an event starts                                                                                |
| `attendees.service.ts`    | Attach a collection of attendees to every event                                                                                                                                                                             |
| `registration.service.ts` | [React to the activities](../../app-framework/agent/listening-to-inbox-and-outbox/) received by the user when someone joins or leaves an event, and [send a notification](../../app-framework/agent/sending-notifications/) |

The agent doesn't need any database. It keeps its key and the list of its users in the `agent/data` directory.

### The emails

The notifications are sent by email by the Pod provider. In local environment, you can see them in the Mailcatcher interface at http://localhost:1080

## Next steps

- [Add new types of data to your app](../add-new-types-of-data-to-your-app/)
- [Deploy your app to production](../deploy-your-app-to-production/)

Enjoy! And if you run into any problem, please don't hesitate to open an [issue](https://github.com/activitypods/activitypods/issues)!
