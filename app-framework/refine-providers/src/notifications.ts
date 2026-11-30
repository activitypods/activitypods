import { arrayOf, fetchJson, fetchWithSession } from './utils';
import { AuthSession, NotificationActivity, UnwatchFn } from './types';

// The WebSocketChannel2023 subscription endpoint is the same for every Pod on a given origin
// (advertised on `.well-known/solid`), so it only needs to be discovered once per origin.
const subscriptionEndpointCache = new Map<string, Promise<string>>();

const discoverSubscriptionEndpoint = (origin: string): Promise<string> => {
  if (!subscriptionEndpointCache.has(origin)) {
    const promise = (async () => {
      const { json } = await fetchJson(`${origin}/.well-known/solid`);
      const endpoint = arrayOf<string>(json['notify:subscription']).find(uri => uri.includes('WebSocketChannel2023'));
      if (!endpoint) {
        throw new Error(`No WebSocketChannel2023 subscription endpoint advertised at ${origin}/.well-known/solid`);
      }
      return endpoint;
    })();
    promise.catch(() => subscriptionEndpointCache.delete(origin));
    subscriptionEndpointCache.set(origin, promise);
  }
  return subscriptionEndpointCache.get(origin)!;
};

export const objectId = (object: NotificationActivity['object']): string | undefined => {
  if (!object) return undefined;
  return typeof object === 'string' ? object : object.id || object['@id'];
};

// A channel stays open a bit after its last listener left, so that it can be reused by a component
// mounted again (navigation, React strict mode) instead of being deleted and created again.
const CLOSE_DELAY = 5000;

type Channel = {
  listeners: Set<(activity: NotificationActivity) => void>;
  ready: Promise<{ socket: WebSocket; channelUri?: string }>;
  session: AuthSession;
  closeTimeout?: ReturnType<typeof setTimeout>;
};

// Shared by all the subscriptions to the same topic, as each channel is costly to create
const channels = new Map<string, Channel>();

const openChannel = async (key: string, topic: string, channel: Channel) => {
  const endpoint = await discoverSubscriptionEndpoint(new URL(topic).origin);

  // Topics on other servers are subscribed through the user's Pod proxy
  const { json } = await fetchWithSession(
    endpoint,
    {
      method: 'POST',
      body: JSON.stringify({
        '@context': { notify: 'http://www.w3.org/ns/solid/notifications#' },
        '@type': 'notify:WebSocketChannel2023',
        'notify:topic': topic
      })
    },
    channel.session
  );

  const receiveFrom: string | undefined = json['notify:receiveFrom'];
  if (!receiveFrom) {
    throw new Error(`The Pod did not return a notify:receiveFrom URL when subscribing to ${topic}`);
  }

  const socket = new WebSocket(receiveFrom);
  socket.addEventListener('message', event => {
    let activity: NotificationActivity;
    try {
      activity = JSON.parse(event.data);
    } catch {
      return; // Ignore malformed / non-JSON messages
    }
    channel.listeners.forEach(listener => listener(activity));
  });
  // If the Pod closes the channel (e.g. it expired), the next subscriptions will open a new one
  socket.addEventListener('close', () => {
    if (channels.get(key) === channel) channels.delete(key);
  });

  return { socket, channelUri: json.id || json['@id'] };
};

const closeChannel = (key: string, channel: Channel) => {
  channels.delete(key);
  channel.ready
    .then(({ socket, channelUri }) => {
      socket.close();
      // Best effort: unsubscribing is a courtesy, the channel will also expire server-side.
      if (channelUri) fetchWithSession(channelUri, { method: 'DELETE' }, channel.session).catch(() => undefined);
    })
    .catch(() => undefined);
};

/**
 * Listen to a [Solid Notifications](https://solidproject.org/TR/notifications-protocol) WebSocket
 * channel for a single `topic` (a resource or a container URI), and call `onActivity` for every
 * activity the Pod sends over it. Resolves once the channel is created. The subscriptions of a user
 * to the same topic share a single channel.
 */
export const subscribeToTopic = async (
  topic: string,
  session: AuthSession,
  onActivity: (activity: NotificationActivity) => void
): Promise<UnwatchFn> => {
  const key = `${session.webId}|${topic}`;
  let channel = channels.get(key);

  if (channel) {
    clearTimeout(channel.closeTimeout);
    channel.session = session;
  } else {
    const newChannel: Channel = { listeners: new Set(), session, ready: undefined as any };
    newChannel.ready = openChannel(key, topic, newChannel);
    newChannel.ready.catch(() => channels.get(key) === newChannel && channels.delete(key));
    channels.set(key, newChannel);
    channel = newChannel;
  }

  // Each subscription has its own listener, even if the same function is given twice
  const listener = (activity: NotificationActivity) => onActivity(activity);
  channel.listeners.add(listener);

  try {
    await channel.ready;
  } catch (e) {
    channel.listeners.delete(listener);
    throw e;
  }

  const current = channel;
  return () => {
    if (!current.listeners.delete(listener) || current.listeners.size > 0) return;
    current.closeTimeout = setTimeout(() => {
      if (current.listeners.size === 0 && channels.get(key) === current) closeChannel(key, current);
    }, CLOSE_DELAY);
  };
};
