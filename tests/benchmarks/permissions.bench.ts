import { execSync } from 'child_process';
import urlJoin from 'url-join';
import waitForExpect from 'wait-for-expect';
import { MIME_TYPES } from '@semapps/mime-types';
import { connectPodProvider, clearAllData, initializeAppServer, installApp } from '../initialize.ts';
import ExampleAppService from '../apps/example3.app.ts';
import * as CONFIG from '../config.ts';
import { BenchmarkReport, NUM_RUNS, time } from './utils.ts';

/**
 * Benchmark of permissions.has on typical cases, to evaluate the cost of each authorizer.
 *
 * For each case, the first call is measured after the Redis cache has been flushed (if BENCH_REDIS_DB is set),
 * then NUM_RUNS calls are measured. If the Pod provider exposes a `perf` service (counting the actions really
 * executed, after the cacher), the number of SPARQL queries and the time spent in each authorizer are reported.
 */

const APP_URI = 'http://localhost:3001/app';
const REDIS_DB = process.env.BENCH_REDIS_DB;
const AUTHORIZERS = ['owner', 'ldp.public-authorizer', 'webacl', 'sai', 'special-rights'];

jest.setTimeout(3600000);

describe('Benchmark permissions.has', () => {
  let podProvider: any, appServer: any, hasPerf: boolean;
  const actors: Record<string, any> = {};
  const uris: Record<string, string> = {};
  const report = new BenchmarkReport('permissions.has');

  const signup = async (i: number) => {
    const actorData = require(`../data/actor${i}.json`);
    const { username } = actorData;
    const { webId } = await podProvider.call('auth.signup', actorData);
    const actor = await podProvider.call(
      'activitypub.actor.awaitCreateComplete',
      { actorUri: webId },
      { meta: { dataset: username } }
    );
    actor.call = (actionName: string, params: any, options: any = {}) =>
      podProvider.call(actionName, params, { ...options, meta: { webId, dataset: username, ...options.meta } });
    return actor;
  };

  beforeAll(async () => {
    await clearAllData();
    podProvider = await connectPodProvider();
    hasPerf = (await podProvider.call('$node.services')).some((s: any) => s.name === 'perf');

    appServer = await initializeAppServer(3001, 'appData', 'app_settings', 1, ExampleAppService);
    await appServer.start();

    for (let i = 1; i <= 3; i++) {
      const actor = await signup(i);
      actors[actor.preferredUsername] = actor;
    }
    const { alice, bob, craig } = actors;

    // Personal Pod of Alice, with an event shared with Bob
    const containerUri = await alice.call('data-registrations.generateFromShapeTree', {
      shapeTreeUri: urlJoin(CONFIG.SHAPE_REPOSITORY_URL!, 'shapetrees/as/Event'),
      podWebId: alice.id
    });
    uris.event = await alice.call('ldp.container.post', {
      containerUri,
      resource: { type: 'Event', name: 'Birthday party' },
      contentType: MIME_TYPES.JSON
    });
    await alice.call('access-authorizations.addForSingleResource', {
      resourceUri: uris.event,
      grantee: bob.id,
      accessModes: ['acl:Read']
    });
    await waitForExpect(async () => {
      const registration = await alice.call('social-agent-registrations.getForAgent', {
        agentUri: bob.id,
        podWebId: alice.id
      });
      expect(registration).toBeTruthy();
      uris.registration = registration.id;
    });

    await installApp(alice, APP_URI, undefined, undefined);
    const activity = await alice.call('activitypub.outbox.post', {
      collectionUri: alice.outbox,
      type: 'Note',
      content: 'Hello',
      to: bob.id
    });
    uris.activity = typeof activity === 'string' ? activity : activity.id;

    // Group Pod of Alice, with an event shared with the members, Bob as member and Craig as admin
    await alice.call('groups.create', { id: 'acme', type: 'foaf:Organization' });
    uris.group = urlJoin(new URL(alice.id).origin, 'acme');
    const callAsGroup = (actionName: string, params: any) =>
      podProvider.call(actionName, params, { meta: { webId: uris.group, dataset: 'acme' } });
    const groupContainerUri = await callAsGroup('data-registrations.generateFromShapeTree', {
      shapeTreeUri: urlJoin(CONFIG.SHAPE_REPOSITORY_URL!, 'shapetrees/as/Event'),
      podWebId: uris.group
    });
    uris.groupEvent = await callAsGroup('ldp.container.post', {
      containerUri: groupContainerUri,
      resource: { type: 'Event', name: 'General assembly' },
      contentType: MIME_TYPES.JSON,
      webId: uris.group
    });
    const getRoleUri = (role: string) =>
      podProvider.call('role-registrations.getUri', { groupWebId: uris.group, role });
    await podProvider.call('role-registrations.addMember', {
      roleRegistrationUri: await getRoleUri('member'),
      agentUri: bob.id
    });
    await podProvider.call('role-registrations.addMember', {
      roleRegistrationUri: await getRoleUri('admin'),
      agentUri: craig.id
    });
    await callAsGroup('access-authorizations.addForSingleResource', {
      resourceUri: uris.groupEvent,
      grantee: await getRoleUri('member'),
      accessModes: ['acl:Read'],
      webId: uris.group
    });
    uris.groupDataRegistry = await callAsGroup('data-registry.waitForResourceCreation', { webId: uris.group });

    await waitForExpect(async () => {
      await expect(
        podProvider.call('permissions.has', { uri: uris.groupEvent, mode: 'acl:Read', webId: bob.id })
      ).resolves.toBe(true);
    });
  });

  afterAll(async () => {
    report.print();
    await podProvider.stop();
    await appServer.stop();
  });

  const summarize = (stats: Record<string, { count: number; time: number }>, runs: number): Record<string, number> => {
    if (!hasPerf) return {};
    const perCall = (name: string, key: 'count' | 'time') => Math.round(((stats[name]?.[key] || 0) / runs) * 10) / 10;
    return {
      queries: perCall('triplestore.query', 'count'),
      ...Object.fromEntries(
        AUTHORIZERS.map(name => [
          name.replace('ldp.', ''),
          perCall(name.includes('.') ? `${name}.hasPermission` : `${name}.authorizer.hasPermission`, 'time')
        ])
      )
    };
  };

  const measure = async (label: string, params: Record<string, string>) => {
    const call = () => podProvider.call('permissions.has', { type: 'resource', ...params });

    if (REDIS_DB) execSync(`docker exec redis redis-cli -n ${REDIS_DB} FLUSHDB`);
    if (hasPerf) await podProvider.call('perf.reset');
    const first = await time(call);
    const firstStats = hasPerf ? await podProvider.call('perf.get') : {};

    if (hasPerf) await podProvider.call('perf.reset');
    await report.measure(label, call, result => ({
      result,
      first: Math.round(first.duration),
      firstQueries: summarize(firstStats, 1).queries
    }));
    const stats = hasPerf ? await podProvider.call('perf.get') : {};
    Object.assign(report.rows[report.rows.length - 1], summarize(stats, NUM_RUNS));
    if (process.env.BENCH_DETAIL) {
      const detail = (st: any) =>
        Object.entries(st)
          .map(([name, { count }]: any) => `${name}:${count}`)
          .join(' ');
      process.stdout.write(`\n## ${label}\nfirst: ${detail(firstStats)}\nruns: ${detail(stats)}\n`);
    }
  };

  test('Measure the permissions checks', async () => {
    const { alice, bob, craig } = actors;
    const read = 'acl:Read';

    await measure('owner reads its event', { uri: uris.event, mode: read, webId: alice.id });
    await measure('grantee reads the event', { uri: uris.event, mode: read, webId: bob.id });
    await measure('stranger reads the event', { uri: uris.event, mode: read, webId: craig.id });
    await measure('anonymous reads the event', { uri: uris.event, mode: read, webId: 'anon' });
    await measure('anonymous reads a WebID', { uri: alice.id, mode: read, webId: 'anon' });
    await measure('registered agent reads its registration', { uri: uris.registration, mode: read, webId: bob.id });
    await measure('app reads an activity', { uri: uris.activity, mode: read, webId: APP_URI });
    await measure('app reads the event', { uri: uris.event, mode: read, webId: APP_URI });
    await measure('group owner reads an event', { uri: uris.groupEvent, mode: read, webId: alice.id });
    await measure('group member reads an event', { uri: uris.groupEvent, mode: read, webId: bob.id });
    await measure('group member writes an event', { uri: uris.groupEvent, mode: 'acl:Write', webId: bob.id });
    await measure('group admin reads the data registry', { uri: uris.groupDataRegistry, mode: read, webId: craig.id });
  });
});
