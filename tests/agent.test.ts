import fs from 'fs';
import os from 'os';
import path from 'path';
import urlJoin from 'url-join';
import { connectPodProvider, clearAllData } from './initialize.ts';
import {
  startAgent,
  PodActivitiesHandlerMixin,
  PodCollectionsHandlerMixin,
  PodResourcesHandlerMixin
} from '../app-framework/agent/src/index.ts';
import * as CONFIG from './config.ts';
import { clearMails, fetchMails, tryUntilTimeout } from './utils.ts';
jest.setTimeout(120000);

const AGENT_PORT = 3005;
const AGENT_URL = `http://localhost:${AGENT_PORT}/`;
const CLIENT_ID = urlJoin(AGENT_URL, 'app.json');

const EVENT_SHAPE_TREE = urlJoin(CONFIG.SHAPE_REPOSITORY_URL, 'shapetrees/as/Event');
const ATTENDEES = 'http://activitypods.org/ns/core#attendees';

const manifest = {
  name: 'Agent',
  description: 'An app with a backend which stores no data',
  accessNeeds: {
    '@user': {
      required: [
        'apods:ReadInbox',
        'apods:ReadOutbox',
        'apods:CreateCollection',
        { shapeTreeUri: EVENT_SHAPE_TREE, accessMode: ['acl:Read', 'acl:Create', 'acl:Update', 'acl:Delete'] }
      ]
    }
  }
};

describe('Agent', () => {
  let podProvider: any, agent: any, alice: any, bob: any, dataDir: string;
  const received: { activity: any; webId: string }[] = [];
  const reminders: any[] = [];
  const updatedEvents: { resource: any; webId: string }[] = [];

  const call = (actor: any, actionName: string, params: any = {}) =>
    podProvider.call(actionName, params, { meta: { webId: actor.id, dataset: actor.preferredUsername } });

  const getChannels = () =>
    call(alice, 'solid-notifications.provider.webhook.getAppChannels', { appUri: CLIENT_ID, webId: alice.id });

  const sendNote = async (content: string) =>
    call(bob, 'activitypub.outbox.post', {
      collectionUri: bob.outbox,
      type: 'Create',
      object: { type: 'Note', content, to: alice.id },
      to: alice.id
    });

  const waitForListener = (box = 'inbox') =>
    tryUntilTimeout(async () => {
      const listeners = await agent.broker.call('pod-watcher.listListeners');
      expect(listeners).toHaveLength(2);
      const listener = listeners.find((l: any) => l.box === box);
      expect(listener).toMatchObject({ webId: alice.id, topic: box === 'inbox' ? alice.inbox : alice.outbox });
      expect(listener.channelUri).toBeTruthy();
      return listener;
    }, 30000);

  const postAsAlice = (activity: any) =>
    call(alice, 'activitypub.outbox.post', { collectionUri: alice.outbox, ...activity });

  // The services of the app are created again on restart
  const startTestAgent = async () => {
    agent = await startAgent({
      dataDir,
      manifestPath: path.join(dataDir, 'app-manifest.json'),
      frontendDir: dataDir,
      publicUrl: AGENT_URL,
      port: AGENT_PORT,
      production: true,
      brokerOptions: { logger: false }
    });
    agent.broker.createService({
      name: 'notes',
      mixins: [PodActivitiesHandlerMixin],
      activities: {
        createNote: {
          match: { type: 'Create', object: { type: 'Note' } },
          onReceive(_ctx: any, activity: any, webId: string) {
            received.push({ activity, webId });
          }
        }
      }
    });
    agent.broker.createService({
      name: 'reminders',
      actions: {
        remind(ctx: any) {
          reminders.push(ctx.params);
        }
      }
    });
    agent.broker.createService({
      name: 'events',
      mixins: [PodCollectionsHandlerMixin],
      settings: {
        shapeTreeUri: EVENT_SHAPE_TREE,
        attachPredicate: ATTENDEES,
        collectionOptions: { ordered: false, summary: 'Attendees' }
      }
    });
    agent.broker.createService({
      name: 'event-updates',
      mixins: [PodResourcesHandlerMixin],
      settings: { type: 'Event' },
      methods: {
        onUpdate(_ctx: any, resource: any, webId: string) {
          updatedEvents.push({ resource, webId });
        }
      }
    });
    await agent.broker.waitForServices(['notes', 'reminders', 'events', 'event-updates']);
  };

  const stopAgent = async () => {
    await new Promise(resolve => agent.server.close(resolve));
    await agent.broker.stop();
  };

  beforeAll(async () => {
    await clearAllData();
    podProvider = await connectPodProvider();

    const actors = [];
    for (let i = 1; i <= 2; i++) {
      const actorData = require(`./data/actor${i}.json`);
      const { webId } = await podProvider.call('auth.signup', actorData);
      actors.push(
        await podProvider.call(
          'activitypub.actor.awaitCreateComplete',
          { actorUri: webId },
          { meta: { dataset: actorData.username } }
        )
      );
    }
    [alice, bob] = actors;

    dataDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'agent-'));
    await fs.promises.writeFile(path.join(dataDir, 'app-manifest.json'), JSON.stringify(manifest));

    await startTestAgent();
  }, 120000);

  afterAll(async () => {
    await stopAgent();
    await podProvider.stop();
    await fs.promises.rm(dataDir, { recursive: true, force: true });
  });

  test('The client ID document declares the inbox of the agent', async () => {
    const document = await (await fetch(CLIENT_ID)).json();
    expect(document.inbox).toBe(urlJoin(AGENT_URL, 'inbox'));
  });

  test('The inbox rejects unsigned activities', async () => {
    const res = await fetch(urlJoin(AGENT_URL, 'inbox'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/ld+json' },
      body: JSON.stringify({ type: 'Delete', actor: alice.id, object: 'http://localhost:3000/alice/x' })
    });
    expect(res.status).toBe(401);
  });

  test('The registration is received in the inbox', async () => {
    await call(alice, 'registration-endpoint.register', { appUri: CLIENT_ID, acceptAllRequirements: true });

    await tryUntilTimeout(async () => {
      const registration = await agent.broker.call('registrations.get', { webId: alice.id });
      expect(registration).toMatchObject({
        webId: alice.id,
        specialRights: expect.arrayContaining(['apods:ReadInbox', 'apods:ReadOutbox', 'apods:CreateCollection'])
      });
    }, 30000);
  });

  test('The nodeinfo gives the number of registrations', async () => {
    const { links } = await (await fetch(urlJoin(AGENT_URL, '.well-known/nodeinfo'))).json();
    const nodeinfo = await (await fetch(links[0].href)).json();
    expect(nodeinfo).toMatchObject({
      version: '2.1',
      usage: { users: { total: 1 } },
      metadata: { frontend_url: AGENT_URL }
    });
  });

  test('The inbox and the outbox are watched with a single channel each', async () => {
    const inboxListener: any = await waitForListener('inbox');
    const outboxListener: any = await waitForListener('outbox');
    const channels = await getChannels();
    expect(channels).toHaveLength(2);
    expect(channels.map((channel: any) => channel.sendTo).sort()).toEqual(
      [inboxListener, outboxListener].map(listener => urlJoin(AGENT_URL, '.webhooks', listener.id)).sort()
    );

    // Checking again keeps the existing channels
    await agent.broker.call('pod-watcher.check', { webId: alice.id });
    expect(await getChannels()).toHaveLength(2);
  });

  test('The activities received by the user are passed to the handlers', async () => {
    await sendNote('Hello Alice');

    await tryUntilTimeout(() => {
      expect(received).toHaveLength(1);
    }, 30000);
    expect(received[0].webId).toBe(alice.id);
    // The note was dereferenced on behalf of Alice
    expect(received[0].activity.object).toMatchObject({ type: 'Note', content: 'Hello Alice' });
  });

  test('A lost channel is created again', async () => {
    const { channelUri } = await waitForListener('inbox');
    await call(alice, 'solid-notifications.provider.webhook.delete', { resourceUri: channelUri, webId: alice.id });
    expect(await getChannels()).toHaveLength(1);

    await agent.broker.call('pod-watcher.check', { webId: alice.id });
    const listener: any = await waitForListener('inbox');
    expect(listener.channelUri).not.toBe(channelUri);
    expect(await getChannels()).toHaveLength(2);

    await sendNote('Hello again');
    await tryUntilTimeout(() => {
      expect(received).toHaveLength(2);
    }, 30000);
  });

  test('After a restart, the same webhooks are used', async () => {
    const listeners = await agent.broker.call('pod-watcher.listListeners');
    const registrations = JSON.parse(await fs.promises.readFile(path.join(dataDir, 'registrations.json'), 'utf8'));
    expect(registrations[alice.id]).toMatchObject({ webId: alice.id });

    await stopAgent();
    await startTestAgent();

    const inboxListener: any = await waitForListener('inbox');
    const outboxListener: any = await waitForListener('outbox');
    expect([inboxListener, outboxListener].map(({ id, channelUri }) => ({ id, channelUri }))).toEqual(
      ['inbox', 'outbox'].map(box => {
        const { id, channelUri } = listeners.find((l: any) => l.box === box);
        return { id, channelUri };
      })
    );
    expect(await getChannels()).toHaveLength(2);

    await sendNote('Hello after restart');
    await tryUntilTimeout(() => {
      expect(received).toHaveLength(3);
    }, 30000);
  });

  test('The resources of a shape tree are written in the container given by the access grants', async () => {
    const eventUri = await agent.broker.call('events.post', {
      resource: { type: 'Event', name: 'Written by the agent' },
      webId: alice.id
    });
    const containerUri = await agent.broker.call('events.getContainerUri', { webId: alice.id });
    expect(eventUri.startsWith(containerUri)).toBe(true);

    const event: any = await agent.broker.call('events.get', { resourceUri: eventUri, webId: alice.id });
    expect(event).toMatchObject({ type: 'Event', name: 'Written by the agent' });
  });

  test('A collection is attached to the events created by the user', async () => {
    const activity = await postAsAlice({ type: 'Create', object: { type: 'Event', name: 'Birthday party' } });
    const eventUri = typeof activity.object === 'string' ? activity.object : activity.object.id;

    const collectionUri = await tryUntilTimeout(async () => {
      const uri = await agent.broker.call('events.getAttached', { resourceUri: eventUri, webId: alice.id });
      expect(uri).toBeTruthy();
      return uri;
    }, 30000);

    await agent.broker.call('events.add', { collectionUri, itemUri: bob.id, webId: alice.id });
    expect(await agent.broker.call('pod-collections.getItems', { collectionUri, webId: alice.id })).toEqual([bob.id]);

    // The app can share the collection it created
    await agent.broker.call('pod-permissions.add', {
      uri: collectionUri,
      agentPredicate: 'acl:agent',
      agentUri: bob.id,
      mode: 'acl:Read',
      webId: alice.id
    });

    // The handler of the updates is called, with the updated event
    await postAsAlice({ type: 'Update', object: { id: eventUri, type: 'Event', name: 'Renamed party' } });
    await tryUntilTimeout(() => {
      expect(updatedEvents.some(({ resource, webId }) => resource.name === 'Renamed party' && webId === alice.id)).toBe(
        true
      );
    }, 30000);
  });

  test('A webhook unknown to the agent is rejected, so that the Pod provider deletes its channel', async () => {
    const res = await fetch(urlJoin(AGENT_URL, '.webhooks', 'unknown'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/ld+json' },
      body: JSON.stringify({ type: 'Add', object: 'http://localhost:3000/x', target: alice.inbox })
    });
    expect(res.status).toBe(404);
  });

  test('A timer calls an action at the given time, unless it is deleted', async () => {
    const inTwoSeconds = new Date(Date.now() + 2000).toISOString();
    await agent.broker.call('timer.set', {
      key: ['remind', alice.id],
      time: inTwoSeconds,
      actionName: 'reminders.remind',
      params: { webId: alice.id }
    });
    await agent.broker.call('timer.set', {
      key: 'cancelled',
      time: inTwoSeconds,
      actionName: 'reminders.remind',
      params: { cancelled: true }
    });
    expect(await agent.broker.call('timer.get', { key: ['remind', alice.id] })).toMatchObject({
      actionName: 'reminders.remind',
      time: inTwoSeconds
    });
    await agent.broker.call('timer.delete', { key: 'cancelled' });
    expect(await agent.broker.call('timer.get', { key: 'cancelled' })).toBe(false);

    await tryUntilTimeout(() => {
      expect(reminders).toEqual([{ webId: alice.id }]);
    }, 10000);
    await new Promise(resolve => setTimeout(resolve, 1000));
    expect(reminders).toHaveLength(1);
    expect(await agent.broker.call('timer.get', { key: ['remind', alice.id] })).toBe(false);
  });

  test('A notification is sent by email to the user', async () => {
    await clearMails();
    await agent.broker.call('pod-notifications.send', {
      recipientUri: alice.id,
      title: 'Agent notification',
      content: 'Something happened',
      actions: [{ caption: 'View', link: '/things/1' }]
    });

    await tryUntilTimeout(async () => {
      const mails = await fetchMails();
      expect(mails.some((mail: any) => mail.subject === 'Agent notification')).toBe(true);
    }, 30000);
  });

  test('The registration and the listeners are removed when the app is unregistered', async () => {
    await call(alice, 'registration-endpoint.remove', { appUri: CLIENT_ID });

    await tryUntilTimeout(async () => {
      expect(await agent.broker.call('registrations.get', { webId: alice.id })).toBeNull();
      expect(await agent.broker.call('pod-watcher.listListeners')).toHaveLength(0);
    }, 30000);
    expect(await getChannels()).toHaveLength(0);
  });

  test('An app which is not registered by the user can still notify them', async () => {
    await clearMails();
    await agent.broker.call('pod-notifications.send', { recipientUri: alice.id, title: 'External notification' });

    await tryUntilTimeout(async () => {
      const mails = await fetchMails();
      expect(mails.some((mail: any) => mail.subject === 'External notification')).toBe(true);
    }, 30000);
  });
});
