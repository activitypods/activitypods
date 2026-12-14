import { readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

// Values by id, kept in a JSON file of the data directory
export interface Store<T> {
  get(id: string): Promise<T | undefined>;
  list(): Promise<T[]>;
  set(id: string, value: T): Promise<void>;
  delete(id: string): Promise<void>;
  // Waits for the pending writes
  flush(): Promise<void>;
}

const createFileStore = <T>(filePath: string): Store<T> => {
  let values: Record<string, T> | undefined;
  let loading: Promise<Record<string, T>> | undefined;
  // Writes are chained, so that concurrent changes are not lost
  let queue: Promise<void> = Promise.resolve();

  const load = () => {
    loading ??= readFile(filePath, 'utf8').then(
      content => (values = JSON.parse(content)),
      e => {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
        return (values = {});
      }
    );
    return loading;
  };
  const update = (change: (all: Record<string, T>) => void) => {
    const next = queue.then(async () => {
      change(await load());
      // Written in another file first, so that a crash cannot leave a truncated file
      await writeFile(`${filePath}.tmp`, JSON.stringify(values, null, 2));
      await rename(`${filePath}.tmp`, filePath);
    });
    // A failed write must not block the next ones
    queue = next.catch(() => {});
    return next;
  };

  return {
    async get(id) {
      return (await load())[id];
    },
    async list() {
      return Object.values(await load());
    },
    set: (id, value) =>
      update(all => {
        all[id] = value;
      }),
    delete: id =>
      update(all => {
        delete all[id];
      }),
    flush: () => queue
  };
};

// One instance by file, as several services may share it
const stores = new Map<string, Store<any>>();

export const createStore = <T>(name: string, { dataDir }: { dataDir: string }): Store<T> => {
  const filePath = path.resolve(dataDir, `${name}.json`);
  if (!stores.has(filePath)) stores.set(filePath, createFileStore<T>(filePath));
  return stores.get(filePath)!;
};
