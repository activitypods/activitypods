import { arrayOf, fetchJson, fetchWithSession, whenIdle } from './utils';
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
// After the connection is lost (e.g. the server restarted), a new channel is requested
const MIN_RETRY_DELAY = 1000;
const MAX_RETRY_DELAY = 60_000;
// A connection which stayed open this long is considered stable, the retries start over
const STABLE_CONNECTION = 30_000;

type Listener = {
  onActivity: (activity: NotificationActivity) => void;
  onReconnect?: () => void;
};

type Channel = {
  listeners: Set<Listener>;
  ready: Promise<void>;
  session: AuthSession;
  socket?: WebSocket;
  channelUri?: string;
  openedAt?: number;
  retryDelay: number;
  closed?: boolean;
  closeTimeout?: ReturnType<typeof setTimeout>;
  retryTimeout?: ReturnType<typeof setTimeout>;
};

// Shared by all the subscriptions to the same topic, as each channel is costly to create
const channels = new Map<string, Channel>();

const connect = async (key: string, topic: string, channel: Channel) => {
  // The channels are not needed to display the data, so their creation must not slow its loading
  await whenIdle();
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
  channel.socket = socket;
  channel.channelUri = json.id || json['@id'];

  socket.addEventListener('open', () => {
    channel.openedAt = Date.now();
  });
  socket.addEventListener('message', event => {
    let activity: NotificationActivity;
    try {
      activity = JSON.parse(event.data);
    } catch {
      return; // Ignore malformed / non-JSON messages
    }
    channel.listeners.forEach(listener => listener.onActivity(activity));
  });
  socket.addEventListener('close', () => {
    if (channel.closed || channel.socket !== socket || channels.get(key) !== channel) return;
    if (channel.listeners.size === 0) {
      channels.delete(key);
    } else {
      if (channel.openedAt && Date.now() - channel.openedAt > STABLE_CONNECTION) channel.retryDelay = MIN_RETRY_DELAY;
      reconnect(key, topic, channel);
    }
  });
};

const reconnect = (key: string, topic: string, channel: Channel) => {
  const delay = channel.retryDelay;
  channel.retryDelay = Math.min(delay * 2, MAX_RETRY_DELAY);
  channel.openedAt = undefined;
  channel.retryTimeout = setTimeout(async () => {
    if (channel.closed) return;
    try {
      await connect(key, topic, channel);
      // Activities may have been missed while disconnected
      channel.listeners.forEach(listener => listener.onReconnect?.());
    } catch {
      if (!channel.closed) reconnect(key, topic, channel);
    }
  }, delay);
};

const closeChannel = (key: string, channel: Channel) => {
  channel.closed = true;
  clearTimeout(channel.retryTimeout);
  channels.delete(key);
  channel.socket?.close();
  // Best effort: unsubscribing is a courtesy, the channel is also forgotten when the socket is closed.
  if (channel.channelUri) {
    fetchWithSession(channel.channelUri, { method: 'DELETE' }, channel.session).catch(() => undefined);
  }
};

/**
 * Listen to a [Solid Notifications](https://solidproject.org/TR/notifications-protocol) WebSocket
 * channel for a single `topic` (a resource or a container URI), and call `onActivity` for every
 * activity the Pod sends over it. The subscriptions of a user to the same topic share a single channel,
 * which is opened once the requests in progress are done. Resolves once the channel is created.
 * If the connection is lost, a new channel is opened and `onReconnect` is called.
 */
export const subscribeToTopic = async (
  topic: string,
  session: AuthSession,
  onActivity: (activity: NotificationActivity) => void,
  onReconnect?: () => void
): Promise<UnwatchFn> => {
  const key = `${session.webId}|${topic}`;
  let channel = channels.get(key);

  if (channel) {
    clearTimeout(channel.closeTimeout);
    channel.session = session;
  } else {
    const newChannel: Channel = { listeners: new Set(), session, retryDelay: MIN_RETRY_DELAY, ready: undefined as any };
    newChannel.ready = connect(key, topic, newChannel);
    newChannel.ready.catch(() => channels.get(key) === newChannel && channels.delete(key));
    channels.set(key, newChannel);
    channel = newChannel;
  }

  // Each subscription has its own listener, even if the same function is given twice
  const listener: Listener = { onActivity, onReconnect };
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
