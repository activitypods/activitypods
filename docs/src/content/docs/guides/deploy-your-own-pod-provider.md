---
title: Deploy your own Pod provider
sidebar:
  order: 3
---

This tutorial will show you how to deploy your own ActivityPods provider to production. If you want to deploy it locally, please have a look at the first part of the tutorial [Create your first social app](../create-your-first-social-app).

We provide a Docker configuration with everything that is needed:

- The backend of the Pod provider
- The frontend of the Pod provider
- [Traefik](https://traefik.io) to orchestrate domain names and SSL certificates
- [Oxigraph](https://github.com/oxigraph/oxigraph) to store semantic data, with one dataset per Pod ([activitypods/oxigraph](https://github.com/activitypods/oxigraph-docker))
- [Redis](https://redis.io) used for cache, jobs queue and by the OIDC provider
- [Arena](https://github.com/bee-queue/arena) to watch the jobs queue

## Installation steps

A Linux server with 2Gb of RAM is required. For large Pod providers, we recommend 4Gb of RAM.

### Point your domains to your server IP

You will need two domains, one for the backend, the other for the frontend. We suggest to use a `app.` subdomain for the frontend. Go to your domain provider and point these two domains to your server IP (with a A-type registration).

### Clone the deployment repository

Connect to your server in SSH and clone the [deployment repository](https://github.com/activitypods/deployment).

```bash
git clone https://github.com/activitypods/deployment.git activitypods
cd activitypods
```

### Install Docker

We have prepared a script to do this easily on Ubuntu-like server:

```bash
./install-docker.sh
```

If that doesn't work with your server config, you can follow [Docker installation instructions](https://docs.docker.com/engine/install/).

### Set the global environment variables

Copy the `.env.example` file to a `.env` file (`cp .env.example .env`) and set your server settings. This file (that is not commited by Git) will be used when loading the docker-compose.yml file and it contains global, cross-containers settings.

```dotenv title=".env"
BACKEND_DOMAIN_NAME=mypod.store
FRONTEND_DOMAIN_NAME=app.mypod.store
LETSENCRYPT_EMAIL=
OXIGRAPH_PASSWORD=
```

### Set the backend environment variables

Copy the `.env.backend` file to a `.env.backend.local` file (`cp .env.backend .env.backend.local`). All the environment variables in this file (that is not commited by Git) are used directly by the backend. You should only take care of the first part of the file:

```dotenv title=".env.backend.local"
SEMAPPS_INSTANCE_NAME=MyPod.store
SEMAPPS_INSTANCE_DESCRIPTION_EN="A Pod provider open to all!"
SEMAPPS_INSTANCE_DESCRIPTION_FR="Un hébergeur de Pod ouvert à tous et à toutes!"

# Frontend config
SEMAPPS_MAPBOX_ACCESS_TOKEN=
SEMAPPS_COLOR_PRIMARY="#43bb71"
SEMAPPS_COLOR_SECONDARY="#314a62"

# Email provider settings
SEMAPPS_FROM_EMAIL=contact@mypod.store
SEMAPPS_FROM_NAME=${SEMAPPS_INSTANCE_NAME}
SEMAPPS_SMTP_HOST=
SEMAPPS_SMTP_PORT=587
SEMAPPS_SMTP_SECURE=false
SEMAPPS_SMTP_USER=
SEMAPPS_SMTP_PASS=

# OIDC Provider
SEMAPPS_COOKIE_SECRET=COOKIE-SECRET
```

A [MapBox](https://mapbox.com) access token is required for the autocomplete feature of location field on the Pod provider frontend. Fortunately MapBox has a generous free tier with 100,000 requests per month, so you should not need to pay anything. But you still need to [get the token](https://docs.mapbox.com/help/getting-started/access-tokens/), otherwise your users won't be able to add addresses.

### Deploy to production

You can now launch the Docker containers with this command:

```bash
make start
```

If there is a problem, you can see the backend logs with the `make logs` command. Errors will be displayed here. You can also call `make attach`, which will give you access to ActivityPods' Moleculer CLI ([Moleculer](https://moleculer.services/) is the microservice framework that all ActivityPods services run on.)

:::caution
If you are on Windows, please note that you might have to enable host networking on your docker engine to get the pod provider backend expose its port.
:::

### Explore your server

The frontend should now be available at the domain you chose. You can try to create an user.

The debug tools are only published on the localhost of the server. To see the jobs queue with Arena, open an SSH tunnel, then go to http://localhost:4567:

```bash
ssh -L 4567:localhost:4567 user@mypod.store
```

## Maintenance

### Promotheus monitoring

The docker-compose.yml file contain images for Promotheus [node-exporter](https://prometheus.io/docs/guides/node-exporter/) and [cadvisor](https://prometheus.io/docs/guides/cadvisor/). The Traefik image also export Prometheus [metrics](https://doc.traefik.io/traefik/observability/metrics/overview/).

You will need to manually open the 9100 port of node-exporter with this command:

```bash
iptables -A INPUT -p tcp --dport 9100 -j ACCEPT
```

The metrics of cadvisor (port 8090) and Traefik (port 8080) are only published on the localhost of the server. If Prometheus runs on another server, it must reach them through an SSH tunnel or a private network.

You can then use these scrape configurations:

```yml
scrape_configs:
  - job_name: node
    static_configs:
      - targets:
          - mypod.store:9100
  - job_name: cadvisor
    static_configs:
      - targets:
          - localhost:8090
  - job_name: traefik
    static_configs:
      - targets:
          - localhost:8080
```
