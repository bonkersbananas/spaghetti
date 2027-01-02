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
  /** One thing at a time: what is done once more must not land after what was asked for later. */
  let last: Promise<unknown> = Promise.resolve();

  function db(): Promise<IDBDatabase> {
    if (dbPromise) return dbPromise;
    const opening = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(dbName, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(storeName)) {
          request.result.createObjectStore(storeName, { keyPath });
        }
      };
      request.onsuccess = () => {
        const database = request.result;
        const forget = () => {
          database.close();
          if (dbPromise === opening) dbPromise = null;
        };
        database.onclose = forget;
        database.onversionchange = forget;
        resolve(database);
      };
      request.onerror = () => {
        dbPromise = null;
        reject(request.error);
      };
    });
    dbPromise = opening;
    return opening;
  }

  type Action<R> = (store: IDBObjectStore) => IDBRequest<R>;
  function run<R>(mode: IDBTransactionMode, action: Action<R>): Promise<R> {
    const done = last.then(async () => {
      const connection = db();
      try {
        return await transact(await connection, mode, action);
      } catch (error) {
        if ((error as DOMException | null)?.name === "QuotaExceededError") throw error;
        if (dbPromise === connection) dbPromise = null;
        void connection.then((database) => database.close()).catch(() => undefined);
        return transact(await db(), mode, action);
      }
    });
    last = done.catch(() => undefined);
    return done;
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
    put: (value: T) => run("readwrite", (store) => store.put(value)).then(() => undefined),
    get: (key: string) => run("readonly", (store) => store.get(key) as IDBRequest<T | undefined>),
    delete: (key: string) => run("readwrite", (store) => store.delete(key)).then(() => undefined),
    clear: () => run("readwrite", (store) => store.clear()).then(() => undefined),
  };
}
