/** A put or a delete of one key, or a clear of them all (no key). */
type Write = { key?: string; done?: Promise<void> };
const overlaps = (a: Write, b: Write) => a.key === undefined || b.key === undefined || a.key === b.key;
const isFull = (error: unknown) => (error as DOMException | null)?.name === "QuotaExceededError";

/**
 * A tiny promise wrapper around one IndexedDB object store. Used for the
 * outbox (captures stay on the device until the server has them) and for the
 * persisted query cache.
 *
 * The browser may end the connection by itself (iOS does in the background), and nothing works on it after that: it is
 * forgotten and opened again, and what failed on it is done once more. Not when the device is full.
 */
export function openStore<T>(dbName: string, storeName: string, keyPath: string) {
  let dbPromise: Promise<IDBDatabase> | null = null;
  /** The open connection, and how many wait for one. */
  let current: IDBDatabase | undefined;
  let waiting = 0;
  /** The writes asked for while anything is under way, in order. */
  let writes: Write[] = [];
  let running = 0;

  function forget(database: IDBDatabase) {
    database.close();
    if (current !== database) return;
    current = undefined;
    dbPromise = null;
  }

  function db(): Promise<IDBDatabase> {
    dbPromise ??= new Promise((resolve, reject) => {
      const request = indexedDB.open(dbName, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(storeName)) {
          request.result.createObjectStore(storeName, { keyPath });
        }
      };
      request.onsuccess = () => {
        const database = request.result;
        database.onclose = database.onversionchange = () => forget(database);
        current = database;
        resolve(database);
      };
      request.onerror = () => {
        dbPromise = null;
        reject(request.error);
      };
    });
    return dbPromise;
  }

  type Action<R> = (store: IDBObjectStore) => IDBRequest<R>;
  /**
   * Starts at once on an open connection (a write of a page that is going must), also while others are under way: the
   * browser keeps those in order. Only while it is opened do things wait, each for its turn.
   */
  async function start<R>(mode: IDBTransactionMode, action: Action<R>): Promise<R> {
    let database = current;
    if (!database || waiting) {
      waiting += 1;
      try {
        database = await db();
      } finally {
        waiting -= 1;
      }
    }
    try {
      return await transact(database, mode, action);
    } catch (error) {
      if (!isFull(error)) forget(database);
      throw error;
    }
  }

  async function run<R>(mode: IDBTransactionMode, action: Action<R>, write?: Write): Promise<R> {
    if (write) writes.push(write);
    running += 1;
    try {
      return await start(mode, action);
    } catch (error) {
      if (isFull(error)) throw error;
      // Done once more, unless the same was written since: that one counts, and mustn't be undone.
      const later = write && writes.slice(writes.indexOf(write) + 1).findLast((one) => overlaps(one, write));
      if (!later) return await start(mode, action);
      if (write.key !== undefined || later.key === undefined) return (await later.done) as R;
      throw error;
    } finally {
      running -= 1;
      if (!running) writes = [];
    }
  }

  function write<R>(action: Action<R>, key?: string): Promise<void> {
    const one: Write = { key };
    one.done = run("readwrite", action, one).then(() => undefined);
    return one.done;
  }

  function transact<R>(database: IDBDatabase, mode: IDBTransactionMode, action: Action<R>): Promise<R> {
    return new Promise((resolve, reject) => {
      const tx = database.transaction(storeName, mode);
      const request = action(tx.objectStore(storeName));
      tx.oncomplete = () => resolve(request.result);
      // As a request fails, its transaction doesn't have the reason yet.
      tx.onerror = () => reject(request.error ?? tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }

  return {
    all: () => run("readonly", (store) => store.getAll() as IDBRequest<T[]>),
    put: (value: T) => write((store) => store.put(value), String(value[keyPath as keyof T])),
    get: (key: string) => run("readonly", (store) => store.get(key) as IDBRequest<T | undefined>),
    delete: (key: string) => write((store) => store.delete(key), key),
    clear: () => write((store) => store.clear()),
  };
}
