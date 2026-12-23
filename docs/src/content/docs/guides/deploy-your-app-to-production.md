---
title: Deploy your app to production
sidebar:
  order: 2
---

This guide will show you how to deploy an app. It assumes that you used the [app boilerplate](https://github.com/activitypods/app-boilerplate) repository that is presented in the [Create your first social app](../create-your-first-social-app/) guide.

The app boilerplate repository includes a [Docker configuration](https://github.com/activitypods/app-boilerplate/blob/master/docker-compose-prod.yml) with everything that is needed for a deployment to production:

- Your app: a single container, in which the agent also serves the frontend
- [Traefik](https://traefik.io) to handle the domain name and the SSL certificate

There is no database to install: the data of your users is stored in their Pods.

## Before you start

- **Choose your domain name carefully.** The URL of the app is its identifier for the Pod providers. If you change it later, it will be considered as another app, and your users will have to authorize it again.
- **Check your shape trees.** If you [created a shape tree](../add-new-types-of-data-to-your-app/#publishing-your-shape-tree), it must be published, and there should be no `http://localhost:30916` URL left in your code.

## Installation steps

You need a Linux server, with the ports 80 and 443 open.

### Point your domain to your server IP

You will need only one domain name. Go to your domain provider and point your domain name to your server IP (with a A-type registration).

### Clone your app repository

Connect to your server in SSH and clone your app repository. If all your code is still local, we recommend to either [fork](https://github.com/activitypods/app-boilerplate/fork) the app boilerplate repository (which will allow you to benefit from improvements) or to create a new repository from scratch.

```bash
git clone https://github.com/my-username/my-app.git my-app
cd my-app
```

### Install Docker

We have prepared a script for Ubuntu:

```bash
./install-docker.sh
```

If that doesn't work with your server config, you can follow [Docker installation instructions](https://docs.docker.com/engine/install/).

### Set the environment variables

Copy the `.env.production` file to a `.env.production.local` file (`cp .env.production .env.production.local`) and set your server settings. This file (that is not committed by Git) will be used when loading the docker-compose-prod.yml file.

```dotenv title=".env.production.local"
# Mandatory information
DOMAIN_NAME=exampleapp.com
LETSENCRYPT_EMAIL=

# Interface language: en or fr
APP_LANG=en

# If you want to enforce a Pod provider for this app
POD_PROVIDER_URL=

# If you want to publish the image to a Docker registry
DOCKER_IMAGE=example-app
```

If `POD_PROVIDER_URL` is empty, the users choose their Pod provider on the login page.

### Deploy to production

Make sure you have `make` installed, then build the image of your app and launch the containers:

```bash
make build-prod
make start-prod
```

Your app should now be available at the domain you chose, and its description at the `/app.json` path.

If there is a problem, you can see the logs of the app with the `make logs-prod` command.

## Maintenance

### Back up the data of the agent

The `data/app` directory contains the key of the agent, the list of its users and its timers. Back it up regularly, and keep it private: with this key, anyone can act on behalf of your app.

### Update your app

```bash
git pull
make build-prod
make start-prod
```

The `DOMAIN_NAME`, `APP_LANG` and `POD_PROVIDER_URL` variables are included in the frontend when it is built. If you change one of them, you also need to run these two `make` commands.

If you changed the access needs of your app, your users may be asked for their consent. See [Changing the access needs](../add-new-types-of-data-to-your-app/#changing-the-access-needs).

## Alternative: Publish a Docker image

You can also build the image on your machine and publish it to a Docker registry, for example if you want to run several apps on the same server, with your own docker-compose.yml file.

In the `.env.production.local` file, set `DOCKER_IMAGE` to the name of the image. With [Docker Hub](https://hub.docker.com/), it will look like `my-docker-hub-username/my-app`. Then run:

```bash
make publish
```

:::caution
Since the domain name is included in the frontend, the image only works for the `DOMAIN_NAME` with which it was built.
:::

When you run this image, the container needs:

- The `PUBLIC_URL` environment variable, with the full URL of the app (for example `https://exampleapp.com`)
- A volume mounted on `/data`, to keep the data of the agent
- A reverse proxy that handles the SSL certificate and forwards the requests to the port 4000
