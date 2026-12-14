import type { ServiceSchema } from 'moleculer';
import { createStore } from '../store.ts';
import { createQueue } from '../jobs.ts';

interface Timer {
  key: string;
  actionName: string;
  params?: Record<string, any>;
  time: string;
  repeat?: number;
}

// Longer delays overflow setTimeout
const MAX_DELAY = 2 ** 31 - 1;

const serializeKey = (key: string | string[]) => (Array.isArray(key) ? key.join('|') : key);

// Calls an action at a given time, or every given milliseconds from that time. The timers are kept in timers.json.
const TimerService: ServiceSchema = {
  name: 'timer',
  dependencies: ['agent'],
  started() {
    this.store = createStore<Timer>('timers', this.broker.metadata);
    this.timeouts = new Map<string, NodeJS.Timeout>();
    this.queue = createQueue<{ actionName: string; params?: Record<string, any> }>(
      'timeouts',
      ({ actionName, params }) => this.broker.call(actionName, params),
      // Tried again after 3 minutes and until about 12 hours later
      { dataDir: this.broker.metadata.dataDir, logger: this.logger, attempts: 8, backoff: 180_000 }
    );
  },
  async stopped() {
    this.listening = false;
    for (const timeout of this.timeouts.values()) clearTimeout(timeout);
    await this.queue?.close();
    await this.store?.flush();
  },
  events: {
    // The timers missed while the agent was stopped are run right away
    async 'agent.listening'() {
      this.listening = true;
      await this.queue.run();
      for (const timer of await this.store.list()) this.schedule(timer);
    }
  },
  methods: {
    schedule(timer: Timer) {
      if (!this.listening) return;
      const delay = new Date(timer.time).getTime() - Date.now();
      this.timeouts.set(
        timer.key,
        delay > MAX_DELAY
          ? setTimeout(() => this.schedule(timer), MAX_DELAY)
          : setTimeout(() => this.fire(timer), Math.max(0, delay))
      );
    },
    async fire(timer: Timer) {
      this.timeouts.delete(timer.key);
      this.queue.add({ actionName: timer.actionName, params: timer.params });
      if (timer.repeat) {
        // The occurrences missed while the agent was stopped are skipped
        const time = new Date(timer.time).getTime();
        const next = time + timer.repeat * Math.max(1, Math.ceil((Date.now() - time) / timer.repeat));
        const nextTimer = { ...timer, time: new Date(next).toISOString() };
        await this.store.set(timer.key, nextTimer);
        this.schedule(nextTimer);
      } else {
        await this.store.delete(timer.key);
      }
    },
    async remove(key: string) {
      clearTimeout(this.timeouts.get(key));
      this.timeouts.delete(key);
      await this.store.delete(key);
    }
  },
  actions: {
    async get(ctx) {
      const timer: Timer | undefined = await this.store.get(serializeKey(ctx.params.key));
      if (!timer) return false;
      const { actionName, params, time } = timer;
      return { actionName, params, time };
    },
    async set(ctx) {
      const { time, actionName, params, repeat } = ctx.params;
      const key = serializeKey(ctx.params.key);
      await this.remove(key);

      if (Number.isNaN(new Date(time).getTime())) {
        this.logger.warn(`Invalid time ${time} for the timer ${key}, ignoring it`);
        return;
      }
      const timer: Timer = { key, actionName, params, time: new Date(time).toISOString(), repeat };
      await this.store.set(key, timer);
      this.schedule(timer);
    },
    async delete(ctx) {
      await this.remove(serializeKey(ctx.params.key));
    }
  }
};

export default TimerService;
