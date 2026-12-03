// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The client's IndexedDB databases. One record per key in each store, so two
 * tabs of the app never overwrite each other's records. Only pages of the
 * server's own origin can open them.
 *
 * A store added later goes in a database of its own, never in a new version
 * of one that exists: a tab of an older release still open on the same
 * origin opens its databases at the version it knows, and a later version
 * would refuse it every call until it reloads.
 */

/** Each database by name, with the stores it holds, all at version 1. */
const DATABASES = {
  "j3-bots": ["credentials", "drafts", "outbox"],
  // The picks of the person's look the server has not taken yet.
  "j3-bots-look": ["look"],
  // What the client keeps only to show it sooner (`CacheStorage`): each
  // record's value, and beside it what `list` reads without the value.
  "j3-bots-cache": ["cache", "cacheIndex"],
} as const;

type DatabaseName = keyof typeof DATABASES;
export type Store = (typeof DATABASES)[DatabaseName][number];

const VERSION = 1;

/** The database that holds each store: every store is named once. */
const HELD_IN: { readonly [S in Store]: DatabaseName } = {
  credentials: "j3-bots",
  drafts: "j3-bots",
  outbox: "j3-bots",
  look: "j3-bots-look",
  cache: "j3-bots-cache",
  cacheIndex: "j3-bots-cache",
};

const databaseOf = (store: Store): DatabaseName => HELD_IN[store];

const done = <A>(request: IDBRequest<A>) =>
  new Promise<A>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

const committed = (transaction: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });

const opening = new Map<DatabaseName, Promise<IDBDatabase>>();

/** The open database that holds `store`. A failure to open is not kept: the next call tries again. */
const database = (store: Store): Promise<IDBDatabase> => {
  const name = databaseOf(store);
  const open = opening.get(name);
  if (open !== undefined) return open;
  const opened = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name, VERSION);
    request.onupgradeneeded = () => {
      for (const each of DATABASES[name]) {
        if (!request.result.objectStoreNames.contains(each)) {
          request.result.createObjectStore(each);
        }
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      // Another tab upgrading the database closes this connection; the next call reopens it.
      db.onversionchange = () => {
        db.close();
        opening.delete(name);
      };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("The database is held open by an older tab"));
  }).catch((error: unknown) => {
    opening.delete(name);
    throw error;
  });
  opening.set(name, opened);
  return opened;
};

export async function get(store: Store, key: string): Promise<unknown> {
  const transaction = (await database(store)).transaction(store, "readonly");
  return done(transaction.objectStore(store).get(key));
}

export async function getAll(store: Store): Promise<ReadonlyMap<string, unknown>> {
  const transaction = (await database(store)).transaction(store, "readonly");
  const objects = transaction.objectStore(store);
  const [keys, values] = await Promise.all([done(objects.getAllKeys()), done(objects.getAll())]);
  const records = new Map<string, unknown>();
  keys.forEach((key, index) => {
    if (typeof key === "string") records.set(key, values[index]);
  });
  return records;
}

/** The records under `keys`, `undefined` for none, all read in one transaction of `store`'s database. */
export async function getEach(
  keys: ReadonlyArray<{ readonly store: Store; readonly key: string }>,
): Promise<ReadonlyArray<unknown>> {
  const [first] = keys;
  if (first === undefined) return [];
  const transaction = (await database(first.store)).transaction(
    [...new Set(keys.map(({ store }) => store))],
    "readonly",
  );
  return Promise.all(keys.map(({ store, key }) => done(transaction.objectStore(store).get(key))));
}

export async function put(store: Store, key: string, value: string): Promise<void> {
  const transaction = (await database(store)).transaction(store, "readwrite");
  transaction.objectStore(store).put(value, key);
  return committed(transaction);
}

export async function remove(store: Store, key: string): Promise<void> {
  const transaction = (await database(store)).transaction(store, "readwrite");
  transaction.objectStore(store).delete(key);
  return committed(transaction);
}

export async function clear(store: Store): Promise<void> {
  const transaction = (await database(store)).transaction(store, "readwrite");
  transaction.objectStore(store).clear();
  return committed(transaction);
}

/** Removes every record of each of `stores`, which are in one database, in one transaction. */
export async function clearEach(stores: ReadonlyArray<Store>): Promise<void> {
  const [first] = stores;
  if (first === undefined) return;
  const transaction = (await database(first)).transaction([...stores], "readwrite");
  for (const store of stores) transaction.objectStore(store).clear();
  return committed(transaction);
}

interface IdbRecord {
  readonly store: Store;
  readonly key: string;
  readonly value: string | null;
}

/** What a record must hold for a transaction to apply: `holds` is given what is stored, or `undefined`. */
export interface IdbExpectation {
  readonly store: Store;
  readonly key: string;
  readonly holds: (stored: unknown) => boolean;
}

/** The expectation that the record holds exactly `value` (`null` for no record). */
export const holding = ({ store, key, value }: IdbRecord): IdbExpectation => ({
  store,
  key,
  holds: (stored) => (stored === undefined ? null : stored) === value,
});

/**
 * Puts or deletes (`value: null`) each record of `changes`, all in one
 * transaction, so all in one database: every change or none. The transaction first reads each record
 * of `expected`, and writes nothing, resolving `false`, unless every one
 * holds what it expects.
 */
export async function commit(
  changes: ReadonlyArray<IdbRecord>,
  expected: ReadonlyArray<IdbExpectation> = [],
): Promise<boolean> {
  const stores = [...new Set([...changes, ...expected].map((record) => record.store))];
  const [first] = stores;
  if (first === undefined) return true;
  // One transaction reaches one database: a commit never spans two.
  if (stores.some((store) => databaseOf(store) !== databaseOf(first))) {
    throw new Error("A commit spans stores of two databases");
  }
  const transaction = (await database(first)).transaction(stores, "readwrite");
  const finished = committed(transaction);
  let holds = true;
  let unread = expected.length;
  const apply = () => {
    if (!holds) return;
    for (const { store, key, value } of changes) {
      if (value === null) transaction.objectStore(store).delete(key);
      else transaction.objectStore(store).put(value, key);
    }
  };
  // The writes go in from the last read's callback, while the transaction is still active.
  for (const expectation of expected) {
    const read = transaction.objectStore(expectation.store).get(expectation.key);
    read.onsuccess = () => {
      if (!expectation.holds(read.result)) holds = false;
      unread -= 1;
      if (unread === 0) apply();
    };
  }
  if (expected.length === 0) apply();
  await finished;
  return holds;
}
