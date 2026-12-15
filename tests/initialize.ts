import path from 'path';
import Redis from 'ioredis';
import fs from 'fs';
import { Parser, Writer, DataFactory } from 'n3';
import { ServiceBroker } from 'moleculer';
import { AuthAccountService } from '@semapps/auth';
import { CoreService as SemAppsCoreService } from '@semapps/core';
import { MIME_TYPES } from '@semapps/mime-types';
import { NodeinfoService } from '@semapps/nodeinfo';
import { ProxyService } from '@semapps/crypto';
import { TripleStoreAdapter } from '@semapps/triplestore';
import { WebAclMiddleware } from '@semapps/webacl';
import { interop, oidc, notify, apods } from '@semapps/ontologies';
import { NotificationsListenerService } from '@semapps/solid';
import RdfJSONSerializer from '../pod-provider/backend/RdfJSONSerializer.ts';
import { clearMails } from './utils.ts';
import * as CONFIG from './config.ts';
Error.stackTraceLimit = Infinity;

const logger = {
  type: 'Console',
  options: {
    level: 'warn',
    // filename: 'moleculer-{date}-{nodeID}.txt',
    formatter: 'simple'
  }
};

const triplestoreAuthorization = `Basic ${Buffer.from(`${CONFIG.TRIPLESTORE_USER}:${CONFIG.TRIPLESTORE_PASSWORD}`).toString('base64')}`;

const listDatasets = async () => {
  const response = await fetch(`${CONFIG.TRIPLESTORE_URL}$/datasets`, {
    headers: { Authorization: triplestoreAuthorization }
  });

  if (response.ok) {
    const json = await response.json();
    return json.datasets.map((dataset: any) => dataset['ds.name'].substring(1));
  }
  return [];
};

const clearDataset = (dataset: any) =>
  fetch(`${CONFIG.TRIPLESTORE_URL + dataset}/update`, {
    method: 'POST',
    body: 'update=CLEAR+ALL', // DROP+ALL is not working with WebACL datasets !
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: triplestoreAuthorization
    }
  });

// Delete all data except special endpoints
const clearSettingsDataset = (dataset: any) =>
  fetch(`${CONFIG.TRIPLESTORE_URL + dataset}/update`, {
    method: 'POST',
    body: `
      DELETE {
        ?subject ?predicate ?object .
      } WHERE {
        ?subject ?predicate ?object .
        FILTER(STRSTARTS(STR(?subject), "urn:"))
      }
    `,
    headers: {
      'Content-Type': 'application/sparql-update',
      Authorization: triplestoreAuthorization
    }
  });

const clearRedisDb = async (redisUrl: any) => {
  const redisClient = new Redis(redisUrl);
  await redisClient.flushdb();
  redisClient.disconnect();
};

// The second Pod provider, used by multi-server tests, shares the same triplestore and Redis with other datasets and databases.
// The usernames must be different on both servers, as the datasets are named after them.
// Redis pub/sub ignores the database number, so the brokers are separated by their namespace.
const POD_PROVIDERS = [
  {
    settingsDataset: 'settings',
    queueServiceUrl: CONFIG.QUEUE_SERVICE_URL,
    oidcProviderUrl: CONFIG.REDIS_OIDC_PROVIDER_URL,
    namespace: undefined
  },
  {
    settingsDataset: CONFIG.AUTH_ACCOUNTS_DATASET_2,
    queueServiceUrl: CONFIG.QUEUE_SERVICE_URL_2,
    oidcProviderUrl: CONFIG.REDIS_OIDC_PROVIDER_URL_2,
    namespace: CONFIG.MOLECULER_NAMESPACE_2
  }
];

const clearAllData = async () => {
  const datasets = await listDatasets();
  const settingsDatasets = POD_PROVIDERS.map(p => p.settingsDataset);
  for (let dataset of datasets) {
    if (settingsDatasets.includes(dataset)) {
      await clearSettingsDataset(dataset);
    } else {
      await clearDataset(dataset);
    }
  }

  for (const { queueServiceUrl, oidcProviderUrl } of POD_PROVIDERS) {
    await clearRedisDb(queueServiceUrl);
    await clearRedisDb(oidcProviderUrl);
  }
  // When the tests are run with a cache
  if (CONFIG.REDIS_CACHE_URL) await clearRedisDb(CONFIG.REDIS_CACHE_URL);

  await clearMails();
};

/**
 * Connect to the Pod provider broker with a Redis transporter
 * @param server 1, or 2 for the second Pod provider of multi-server tests
 */
const connectPodProvider = async (server = 1) => {
  const broker = new ServiceBroker({
    nodeID: `test-node`,
    namespace: POD_PROVIDERS[server - 1].namespace,
    logger: false,
    transporter: CONFIG.REDIS_TRANSPORTER_URL,
    serializer: new RdfJSONSerializer()
  });

  await broker.start();

  // If the service is available, it means we are connected to the Pod provider broker
  try {
    await broker.waitForServices(['ldp'], server > 1 ? 30000 : undefined);
  } catch (e) {
    await broker.stop();
    throw new Error(`Pod provider ${server} not running (start both with "yarn run test" in pod-provider/backend)`);
  }

  // Reset internal cache (the channels have been deleted, but they are still in a this.channels array)
  await broker.waitForServices(['solid-notifications.provider.webhook']);
  await broker.call('solid-notifications.provider.webhook.resetCache');

  return broker;
};

const initializeAppServer = async (
  port: any,
  mainDataset: any,
  settingsDataset: any,
  queueServiceDb: any,
  appService: any
) => {
  const baseUrl = `http://localhost:${port}/`;
  const queueServiceUrl = `redis://localhost:6379/${queueServiceDb}`;

  await clearRedisDb(queueServiceUrl);

  const broker = new ServiceBroker({
    nodeID: `server${port}`,
    middlewares: [WebAclMiddleware({ baseUrl })],
    logger
  });

  broker.createService({
    mixins: [SemAppsCoreService],
    settings: {
      baseUrl,
      baseDir: path.resolve(__dirname),
      triplestore: {
        url: CONFIG.TRIPLESTORE_URL,
        user: CONFIG.TRIPLESTORE_USER,
        password: CONFIG.TRIPLESTORE_PASSWORD,
        mainDataset
      },
      keys: {
        actorsKeyPairsDir: null
      },
      ontologies: [interop, oidc, apods, notify],
      jsonld: {
        cachedContextFiles: [
          {
            uri: 'https://www.w3.org/ns/activitystreams',
            file: path.resolve(__dirname, '../pod-provider/backend/config/context-as.json')
          },
          {
            uri: 'https://w3id.org/security/multikey/v1',
            file: path.resolve(__dirname, '../pod-provider/backend/config/context-multikey.json')
          },
          {
            uri: 'https://www.w3.org/ns/solid/oidc-context.jsonld',
            file: path.resolve(__dirname, '../pod-provider/backend/config/context-oidc.json')
          },
          {
            uri: 'https://www.w3.org/ns/solid/notifications-context/v1',
            file: path.resolve(__dirname, '../pod-provider/backend/config/context-notifications.json')
          }
        ]
      },
      activitypub: {
        queueServiceUrl
      },
      api: {
        port
      },
      ldp: {
        resourcesWithContainerPath: false
      },
      webid: false
    }
  });

  broker.createService({
    mixins: [AuthAccountService],
    adapter: new TripleStoreAdapter({ type: 'AuthAccount', dataset: settingsDataset })
  });

  broker.createService({
    mixins: [NodeinfoService],
    settings: {
      baseUrl
    }
  });

  broker.createService({
    mixins: [NotificationsListenerService],
    adapter: new TripleStoreAdapter({ type: 'WebhookChannelListener', dataset: settingsDataset }),
    settings: {
      baseUrl
    }
  });

  broker.createService({ mixins: [ProxyService] });

  broker.createService({ mixins: [appService], settings: { queueServiceUrl } });

  return broker;
};

// Each resource is stored in its own graph, with its blank nodes
const turtleToGraphsUpdate = (turtle: string) => {
  const quads = new Parser().parse(turtle);
  const blankNodesGraphs: Record<string, string> = {};
  const getGraph = (term: any) =>
    term.termType === 'NamedNode' ? term.value.split('#')[0] : blankNodesGraphs[term.value];

  let found = true;
  while (found) {
    found = false;
    for (const { subject, object } of quads) {
      if (object.termType === 'BlankNode' && !blankNodesGraphs[object.value] && getGraph(subject)) {
        blankNodesGraphs[object.value] = getGraph(subject);
        found = true;
      }
    }
  }

  const graphs: Record<string, any[]> = {};
  for (const { subject, predicate, object } of quads) {
    (graphs[getGraph(subject)] ||= []).push(DataFactory.quad(subject, predicate, object));
  }

  return `INSERT DATA { ${Object.entries(graphs)
    .map(([graph, triples]) => `GRAPH <${graph}> { ${new Writer({ format: 'N-Triples' }).quadsToString(triples)} }`)
    .join('\n')} }`;
};

const createActor = async (podProvider: any, username = 'alice') => {
  let defaultData = await fs.promises.readFile('./templates/actor_default.ttl', 'utf8');
  let aclData = await fs.promises.readFile('./templates/actor_acl.ttl', 'utf8');
  let settingsData = await fs.promises.readFile('./templates/actor_settings.ttl', 'utf8');

  if (username !== 'alice') {
    defaultData = defaultData.replaceAll('alice', username);
    aclData = aclData.replaceAll('alice', username);
    settingsData = settingsData.replaceAll('alice', username);
  }

  if (!(await podProvider.call('triplestore.dataset.exist', { dataset: 'settings' }))) {
    await podProvider.call('triplestore.dataset.create', { dataset: 'settings', secure: false });
  }

  if (!(await podProvider.call('triplestore.dataset.exist', { dataset: username }))) {
    await podProvider.call('triplestore.dataset.create', { dataset: username, secure: true });
  }

  await podProvider.call('triplestore.update', {
    query: turtleToGraphsUpdate(defaultData),
    dataset: username
  });

  await podProvider.call('triplestore.insert', {
    resource: aclData,
    contentType: MIME_TYPES.TURTLE,
    graphName: 'http://semapps.org/webacl',
    dataset: username
  });

  await podProvider.call('triplestore.insert', {
    resource: settingsData,
    contentType: MIME_TYPES.TURTLE,
    dataset: 'settings'
  });

  const webId = 'http://localhost:3000/' + username;

  let actor = await podProvider.call('activitypub.actor.get', { actorUri: webId });

  // Shortcut to make it easier to write tests
  actor.call = (actionName: any, params: any, options = {}) =>
    podProvider.call(actionName, params, {
      ...options,
      meta: { ...options.meta, webId, dataset: username }
    });

  return actor;
};

const getAppAccessNeeds = async (actor: any, appUri: any) => {
  const app = await actor.call('ldp.resource.get', {
    resourceUri: appUri,
    accept: MIME_TYPES.JSON
  });

  let requiredAccessNeedGroup;
  let optionalAccessNeedGroup;
  for (const accessNeedUri of app['interop:hasAccessNeedGroup']) {
    const accessNeedGroup = await actor.call('ldp.resource.get', {
      resourceUri: accessNeedUri,
      accept: MIME_TYPES.JSON
    });
    if (accessNeedGroup['interop:accessNecessity'] === 'interop:AccessRequired') {
      requiredAccessNeedGroup = accessNeedGroup;
    } else {
      optionalAccessNeedGroup = accessNeedGroup;
    }
  }

  return [requiredAccessNeedGroup, optionalAccessNeedGroup];
};

const installApp = async (actor: any, appUri: any, acceptedAccessNeeds: any, acceptedSpecialRights: any) => {
  // If the accepted needs are not specified, use the app required access needs
  if (!acceptedAccessNeeds && !acceptedSpecialRights) {
    const [requiredAccessNeedGroup] = await getAppAccessNeeds(actor, appUri);
    acceptedAccessNeeds = requiredAccessNeedGroup['interop:hasAccessNeed'];
    acceptedSpecialRights = requiredAccessNeedGroup['apods:hasSpecialRights'];
  }

  return await actor.call('registration-endpoint.register', {
    appUri,
    acceptedAccessNeeds,
    acceptedSpecialRights
  });
};

export {
  listDatasets,
  clearDataset,
  clearRedisDb,
  clearAllData,
  connectPodProvider,
  initializeAppServer,
  createActor,
  getAppAccessNeeds,
  installApp
};
