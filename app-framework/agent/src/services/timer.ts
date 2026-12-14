import { createHash } from 'node:crypto';
import type { ServiceSchema } from 'moleculer';
import { createQueue } from '../redis.ts';

interface Timeout {
  actionName: string;
  params?: Record<string, any>;
  time: string;
}

// Bull does not accept every character in job ids
const getJobId = (key: string | string[]) =>
  createHash('sha256')
    .update(Array.isArray(key) ? key.join('|') : key)
    .digest('hex');

// Calls an action at a given time, or every given milliseconds from that time
const TimerService: ServiceSchema = {
  name: 'timer',
  dependencies: ['agent'],
  started() {
    this.queue = createQueue<Timeout>(
      'timeouts',
      this.broker.metadata,
      job => this.broker.call(job.data.actionName, job.data.params),
      {
        logger: this.logger,
        defaultJobOptions: {
          // Tried again after 3 minutes and until about 12 hours later
          attempts: 8,
          backoff: { type: 'exponential', delay: 180_000 },
          // Otherwise a timer with the same key could not be set again
          removeOnFail: true
        }
      }
    );
  },
  async stopped() {
    await this.queue?.close();
  },
  events: {
    'agent.listening'() {
      this.queue.run();
    }
  },
  actions: {
    async get(ctx) {
      const id = getJobId(ctx.params.key);
      const scheduler = await this.queue.queue.getJobScheduler(id);
      if (scheduler) return scheduler.template?.data ?? false;
      const job = await this.queue.queue.getJob(id);
      return (await job?.isDelayed()) ? job.data : false;
    },
    async set(ctx) {
      const { key, time, actionName, params, repeat } = ctx.params;
      await this.actions.delete({ key }, { parentCtx: ctx });

      const timestamp = new Date(time).getTime();
      if (Number.isNaN(timestamp)) {
        this.logger.warn(`Invalid time ${time} for the timer ${key}, ignoring it`);
        return;
      }

      const id = getJobId(key);
      const data: Timeout = { actionName, params, time };
      if (repeat) {
        await this.queue.queue.upsertJobScheduler(
          id,
          { every: repeat, startDate: timestamp },
          { name: 'timeout', data }
        );
      } else {
        await this.queue.add('timeout', data, { jobId: id, delay: Math.max(0, timestamp - Date.now()) });
      }
    },
    async delete(ctx) {
      const id = getJobId(ctx.params.key);
      await this.queue.queue.removeJobScheduler(id);
      const job = await this.queue.queue.getJob(id);
      try {
        await job?.remove();
      } catch (e) {
        // A running job cannot be removed
        this.logger.warn(`Could not remove the timer ${ctx.params.key}: ${(e as Error).message}`);
      }
    }
  }
};

export default TimerService;
