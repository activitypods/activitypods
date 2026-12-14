import { randomUUID } from 'node:crypto';
import type { LoggerInstance } from 'moleculer';
import { createStore } from './store.ts';

// Thrown by a job which must not be tried again
export class UnrecoverableError extends Error {
  name = 'UnrecoverableError';
}

interface StoredJob<T> {
  id: string;
  queue: string;
  data: T;
  attempts: number;
  nextAttemptAt: string;
}

export interface JobQueue<T> {
  add(data: T): void;
  // Starts the jobs which were waiting for a retry when the agent stopped
  run(): Promise<void>;
  close(): Promise<void>;
}

/**
 * Jobs are run right away. Only those which failed are kept in jobs.json, until they succeed or give up,
 * with an exponential delay between the attempts.
 */
export const createQueue = <T>(
  name: string,
  processor: (data: T) => Promise<any>,
  {
    dataDir,
    logger,
    attempts = 5,
    backoff = 30_000
  }: { dataDir: string; logger: LoggerInstance; attempts?: number; backoff?: number }
): JobQueue<T> => {
  const store = createStore<StoredJob<T>>('jobs', { dataDir });
  const timeouts = new Map<string, NodeJS.Timeout>();
  const running = new Set<Promise<void>>();
  let closed = false;

  const attempt = async (id: string, data: T, attemptsMade: number) => {
    try {
      await processor(data);
      if (attemptsMade > 0) await store.delete(id);
    } catch (e) {
      const error = e as Error;
      const made = attemptsMade + 1;
      if (made < attempts && error.name !== 'UnrecoverableError') {
        logger.warn(`Job of queue ${name} failed (attempt ${made}/${attempts}, will retry): ${error.message}`);
        const delay = backoff * 2 ** (made - 1);
        await store.set(id, {
          id,
          queue: name,
          data,
          attempts: made,
          nextAttemptAt: new Date(Date.now() + delay).toISOString()
        });
        schedule(id, data, made, delay);
      } else {
        logger.warn(`Job of queue ${name} failed (attempt ${made}/${attempts}, giving up): ${error.message}`);
        if (attemptsMade > 0) await store.delete(id);
      }
    }
  };

  const start = (id: string, data: T, attemptsMade: number) => {
    const promise = attempt(id, data, attemptsMade).catch(e =>
      logger.error(`Could not keep the job ${id} of queue ${name}`, e)
    );
    running.add(promise);
    promise.finally(() => running.delete(promise));
  };

  const schedule = (id: string, data: T, attemptsMade: number, delay: number) => {
    if (closed) return;
    timeouts.set(
      id,
      setTimeout(() => {
        timeouts.delete(id);
        start(id, data, attemptsMade);
      }, delay)
    );
  };

  return {
    add(data) {
      if (!closed) start(randomUUID(), data, 0);
    },
    async run() {
      for (const job of await store.list()) {
        if (job.queue === name && !timeouts.has(job.id)) {
          schedule(job.id, job.data, job.attempts, Math.max(0, new Date(job.nextAttemptAt).getTime() - Date.now()));
        }
      }
    },
    async close() {
      closed = true;
      for (const timeout of timeouts.values()) clearTimeout(timeout);
      timeouts.clear();
      await Promise.allSettled(running);
      await store.flush();
    }
  };
};
