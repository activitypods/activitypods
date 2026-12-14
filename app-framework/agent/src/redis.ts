import { createHash } from 'node:crypto';
import { Queue, Worker, type Job, type JobsOptions } from 'bullmq';
import { Redis } from 'ioredis';
import type { LoggerInstance } from 'moleculer';

export interface RedisOptions {
  redisUrl: string;
  clientId: string;
}

// Several agents may share the same Redis server
const getPrefix = (clientId: string) => `agent-${createHash('sha256').update(clientId).digest('hex').slice(0, 12)}`;

// Bull needs connections which retry forever
const connect = (redisUrl: string) => new Redis(redisUrl, { maxRetriesPerRequest: null });

// Values by id, kept in a Redis hash
export interface Store<T> {
  get(id: string): Promise<T | undefined>;
  list(): Promise<T[]>;
  set(id: string, value: T): Promise<void>;
  delete(id: string): Promise<void>;
  close(): Promise<void>;
}

export const createStore = <T>(name: string, { redisUrl, clientId }: RedisOptions): Store<T> => {
  const redis = connect(redisUrl);
  const key = `${getPrefix(clientId)}:${name}`;
  return {
    async get(id) {
      const value = await redis.hget(key, id);
      return value ? JSON.parse(value) : undefined;
    },
    async list() {
      return Object.values(await redis.hgetall(key)).map(value => JSON.parse(value));
    },
    async set(id, value) {
      await redis.hset(key, id, JSON.stringify(value));
    },
    async delete(id) {
      await redis.hdel(key, id);
    },
    async close() {
      await redis.quit();
    }
  };
};

export interface JobQueue<T> {
  queue: Queue<T>;
  worker: Worker<T>;
  add(name: string, data: T, options?: JobsOptions): Promise<Job<T>>;
  // The worker only starts when asked, so that the handlers are known before the first job
  run(): void;
  close(): Promise<void>;
}

export const createQueue = <T>(
  name: string,
  { redisUrl, clientId }: RedisOptions,
  processor: (job: Job<T>) => Promise<any>,
  {
    logger,
    concurrency = 5,
    defaultJobOptions
  }: { logger: LoggerInstance; concurrency?: number; defaultJobOptions?: JobsOptions }
): JobQueue<T> => {
  const prefix = getPrefix(clientId);
  const connections = [connect(redisUrl), connect(redisUrl)];
  const queue = new Queue<T>(name, {
    connection: connections[0],
    prefix,
    defaultJobOptions: { removeOnComplete: true, removeOnFail: 1000, ...defaultJobOptions }
  });
  const worker = new Worker<T>(name, processor, {
    connection: connections[1],
    prefix,
    concurrency,
    autorun: false
  });
  // Without a listener, an error event would crash the process
  worker.on('error', error => logger.warn(`Queue ${name}: ${error.message}`));
  worker.on('failed', (job, error) => {
    if (!job) return;
    const attempts = job.opts.attempts ?? 1;
    const end = job.attemptsMade < attempts && error.name !== 'UnrecoverableError' ? 'will retry' : 'giving up';
    logger.warn(
      `Job ${job.name} of queue ${name} failed (attempt ${job.attemptsMade}/${attempts}, ${end}): ${error.message}`
    );
  });

  return {
    queue,
    worker,
    add: (jobName, data, options) => queue.add(jobName as any, data as any, options) as Promise<Job<T>>,
    run() {
      if (!worker.isRunning()) worker.run().catch(() => {});
    },
    async close() {
      await worker.close();
      await queue.close();
      await Promise.all(connections.map(connection => connection.quit().catch(() => {})));
    }
  };
};
