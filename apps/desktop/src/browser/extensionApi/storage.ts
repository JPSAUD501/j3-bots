// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics globalConsole:off -- runs in the extension's own world, outside any Effect program: its console is where Chrome reports an unchecked `runtime.lastError`.

// `chrome.storage.sync` and `chrome.storage.managed` as Chrome has them with
// no one signed in (decision 0181). Electron keeps an extension's `local` and
// `session` areas, and gives it `sync` and `managed` objects whose every call
// fails with `"sync" is not available in this instance of Chrome` (**Verified**
// on Electron 44.11.6, castlabs, Chromium 152).
//
// `sync` is kept in the extension's own `local` store, under keys of J3's
// (`SYNC_PREFIX`), which `local` no longer shows: its reads, its keys, its
// bytes in use, its `clear` and its events are of the extension's own keys
// alone. That store is the one every context of the extension reaches, its
// content scripts included, and the one whose changes Electron tells every
// one of them, so `sync`'s changes reach each as `onChanged` with the area
// `"sync"`. It is kept on disk, and goes with the extension when it is
// removed, as Chrome's does when no one is signed in.
//
// The function runs where the extension's scripts run: in the main world of
// its pages and its service worker (`extensionApi.preload.ts`), and first in
// the world of its content scripts, as a script of J3's the copy it loads
// from names before its own (`siteAccess.ts`, `withPrelude`). Electron
// serializes it to run it in a page's main world, and it is written into
// that file as its own text, so it names nothing outside its own body but
// the platform's globals.

export function installStorageAreas(): void {
  type Callable = (...args: Array<unknown>) => unknown;
  type Items = Record<string, unknown>;

  /** Where `sync`'s items are kept in `local`. Kept on the person's disk: never change it. */
  const SYNC_PREFIX = "j3-bots.storage.sync:";
  /** Set once the areas are here: a content script's world runs the prelude once per script. */
  const INSTALLED = Symbol.for("j3-bots.storage-areas");

  const isCallable = (value: unknown): value is Callable => typeof value === "function";
  const isObject = (value: unknown): value is object => typeof value === "object" && value !== null;
  const isItems = (value: unknown): value is Items =>
    isObject(value) && !Array.isArray(value) && !(value instanceof Date);
  const field = (value: unknown, key: string): unknown =>
    isObject(value) ? Reflect.get(value, key) : undefined;

  if (Reflect.get(globalThis, INSTALLED) === true) return;
  const chrome: unknown = Reflect.get(globalThis, "chrome");
  const storage = field(chrome, "storage");
  const local = field(storage, "local");
  const changed = field(storage, "onChanged");
  if (!isObject(storage) || !isObject(local) || !isObject(changed)) return;
  Reflect.defineProperty(globalThis, INSTALLED, { value: true });
  const runtime = field(chrome, "runtime");
  const nativeSync = field(storage, "sync");

  // ---------------------------------------------------------------------------
  // Calls

  const errorOf = (cause: unknown) =>
    cause instanceof Error ? cause.message : typeof cause === "string" ? cause : String(cause);

  /** Calls `local`'s own `name`, with a callback so it answers in Manifest V2 too. */
  const native = (name: string, args: ReadonlyArray<unknown>) =>
    new Promise<unknown>((resolve, reject) => {
      const run = field(local, name);
      if (!isCallable(run)) {
        reject(new Error(`storage.${name} is not available.`));
        return;
      }
      Reflect.apply(run, local, [
        ...args,
        (value: unknown) => {
          const error = field(runtime, "lastError");
          if (error === undefined || error === null) resolve(value);
          else reject(new Error(String(field(error, "message"))));
        },
      ]);
    });

  /**
   * Has `run` see `message` as `chrome.runtime.lastError`, as a callback of a
   * failed call does. One it never reads is logged, as Chrome logs it.
   */
  const withLastError = (message: string, run: () => void) => {
    let read = false;
    const error = { message };
    const set =
      isObject(runtime) &&
      Reflect.defineProperty(runtime, "lastError", {
        get: () => {
          read = true;
          return error;
        },
        configurable: true,
        enumerable: true,
      });
    try {
      run();
    } finally {
      if (set && isObject(runtime)) Reflect.deleteProperty(runtime, "lastError");
      if (!read) console.error(`Unchecked runtime.lastError: ${message}`);
    }
  };

  /**
   * A function of a storage area, as Chrome's are: its arguments checked as
   * it is called, a `TypeError` with Chrome's words when they fit none of its
   * forms; then a promise, or, given a callback last, the callback called
   * with the value, `chrome.runtime.lastError` set on a failure.
   */
  const method =
    (
      signature: string,
      takes: (args: ReadonlyArray<unknown>) => boolean,
      run: (args: ReadonlyArray<unknown>) => Promise<unknown>,
    ) =>
    (...given: Array<unknown>): unknown => {
      const last = given.at(-1);
      const callback = isCallable(last) ? last : undefined;
      const args = callback === undefined ? given : given.slice(0, -1);
      // A trailing `undefined` is an optional argument left out.
      while (args.length > 0 && args.at(-1) === undefined) args.pop();
      if (!takes(args))
        throw new TypeError(`Error in invocation of storage.${signature}: No matching signature.`);
      const promise = Promise.resolve().then(() => run(args));
      if (callback === undefined) return promise;
      promise.then(
        (value) => {
          callback(value);
        },
        (cause: unknown) => withLastError(errorOf(cause), () => callback()),
      );
      return undefined;
    };

  const isKeys = (value: unknown) =>
    typeof value === "string" ||
    (Array.isArray(value) && value.every((each) => typeof each === "string"));
  const none = (args: ReadonlyArray<unknown>) => args.length === 0;
  const optionalKeys = (args: ReadonlyArray<unknown>) =>
    args.length === 0 || (args.length === 1 && (args[0] === null || isKeys(args[0])));
  const optionalQuery = (args: ReadonlyArray<unknown>) =>
    args.length === 0 ||
    (args.length === 1 && (args[0] === null || isKeys(args[0]) || isItems(args[0])));
  const keysOf = (value: unknown): ReadonlyArray<string> =>
    typeof value === "string"
      ? [value]
      : Array.isArray(value)
        ? value.filter((each): each is string => typeof each === "string")
        : [];
  const SIGNATURES = {
    get: "get(optional [string|array|object] keys, optional function callback)",
    getKeys: "getKeys(optional function callback)",
    getBytesInUse: "getBytesInUse(optional [string|array] keys, optional function callback)",
    set: "set(object items, optional function callback)",
    remove: "remove([string|array] keys, optional function callback)",
    clear: "clear(optional function callback)",
    setAccessLevel: "setAccessLevel(object accessOptions, optional function callback)",
  };

  // ---------------------------------------------------------------------------
  // Keys: the extension's own in `local`, and `sync`'s under J3's prefix

  const isSyncKey = (key: string) => key.startsWith(SYNC_PREFIX);
  const toSync = (key: string) => `${SYNC_PREFIX}${key}`;
  const fromSync = (key: string) => key.slice(SYNC_PREFIX.length);
  /** The items of `all` whose keys `keep` takes, under the names `rename` gives them. */
  const pick = (all: unknown, keep: (key: string) => boolean, rename: (key: string) => string) => {
    const out: Items = {};
    if (isObject(all))
      for (const [key, value] of Object.entries(all)) if (keep(key)) out[rename(key)] = value;
    return out;
  };
  const same = (key: string) => key;
  const notSync = (key: string) => !isSyncKey(key);
  const storedKeys = async () => {
    const keys = await native("getKeys", []);
    return Array.isArray(keys) ? keys.filter((key): key is string => typeof key === "string") : [];
  };

  // ---------------------------------------------------------------------------
  // Events

  /**
   * An event as Chrome's `chrome.events.Event`, told from Electron's own
   * `storage.onChanged`: `split` says what each of its changes is to these
   * listeners, as the arguments of each call.
   */
  const derived = (
    split: (changes: Items, area: string) => ReadonlyArray<ReadonlyArray<unknown>>,
  ) => {
    const listeners = new Map<unknown, Callable>();
    const add = field(changed, "addListener");
    const remove = field(changed, "removeListener");
    return {
      addListener(listener: unknown) {
        if (!isCallable(listener) || listeners.has(listener) || !isCallable(add)) return;
        const heard = (changes: unknown, area: unknown) => {
          if (!isItems(changes) || typeof area !== "string") return;
          for (const args of split(changes, area)) listener(...args);
        };
        listeners.set(listener, heard);
        Reflect.apply(add, changed, [heard]);
      },
      removeListener(listener: unknown) {
        const heard = listeners.get(listener);
        if (heard === undefined || !isCallable(remove)) return;
        listeners.delete(listener);
        Reflect.apply(remove, changed, [heard]);
      },
      hasListener: (listener: unknown) => listeners.has(listener),
      hasListeners: () => listeners.size > 0,
    };
  };
  const ownChanges = (changes: Items) => pick(changes, notSync, same);
  const syncChanges = (changes: Items) => pick(changes, isSyncKey, fromSync);
  /** A call of the listener with `changes` and `rest`, or none when no key changed. */
  const told = (changes: Items, ...rest: ReadonlyArray<unknown>) =>
    Object.keys(changes).length > 0 ? [[changes, ...rest]] : [];

  // ---------------------------------------------------------------------------
  // `local`: the extension's own keys alone

  const localArea = { ...local };
  const localCall =
    (name: string) =>
    (...args: Array<unknown>): unknown => {
      const run = field(local, name);
      return isCallable(run) ? Reflect.apply(run, local, args) : undefined;
    };
  /** Whether `args`, a call's arguments, its callback among them, ask of the whole area. */
  const ofAll = (args: ReadonlyArray<unknown>) => {
    const first = args[0];
    return args.length === 0 || first === null || first === undefined || isCallable(first);
  };
  const ownGet = method(SIGNATURES.get, optionalQuery, async () =>
    pick(await native("get", [null]), notSync, same),
  );
  const ownBytes = method(SIGNATURES.getBytesInUse, optionalKeys, async () =>
    native("getBytesInUse", [(await storedKeys()).filter(notSync)]),
  );
  Object.assign(localArea, {
    get: (...args: Array<unknown>) => (ofAll(args) ? ownGet : localCall("get"))(...args),
    getBytesInUse: (...args: Array<unknown>) =>
      (ofAll(args) ? ownBytes : localCall("getBytesInUse"))(...args),
    getKeys: method(SIGNATURES.getKeys, none, async () => (await storedKeys()).filter(notSync)),
    set: localCall("set"),
    remove: localCall("remove"),
    clear: method(SIGNATURES.clear, none, async () => {
      const own = (await storedKeys()).filter(notSync);
      if (own.length > 0) await native("remove", [own]);
    }),
    setAccessLevel: localCall("setAccessLevel"),
    onChanged: derived((changes, area) => (area === "local" ? told(ownChanges(changes)) : [])),
  });

  // ---------------------------------------------------------------------------
  // `sync`, kept in `local` under J3's prefix, with Chrome's sync quotas

  /** A number of Electron's own `sync`, which has Chrome's constants, or Chrome's. */
  const constant = (name: string, chromes: number) => {
    const value = field(nativeSync, name);
    return typeof value === "number" ? value : chromes;
  };
  const QUOTA_BYTES = constant("QUOTA_BYTES", 102_400);
  const QUOTA_BYTES_PER_ITEM = constant("QUOTA_BYTES_PER_ITEM", 8_192);
  const MAX_ITEMS = constant("MAX_ITEMS", 512);
  const MAX_WRITE_OPERATIONS_PER_HOUR = constant("MAX_WRITE_OPERATIONS_PER_HOUR", 1_800);
  const MAX_WRITE_OPERATIONS_PER_MINUTE = constant("MAX_WRITE_OPERATIONS_PER_MINUTE", 120);
  const MAX_SUSTAINED_WRITE_OPERATIONS_PER_MINUTE = constant(
    "MAX_SUSTAINED_WRITE_OPERATIONS_PER_MINUTE",
    1_000_000,
  );

  /**
   * An item's size as Chrome counts it against the quotas: its key's bytes
   * and its value's as JSON, in UTF-8 (**Read** in Chromium 152.0.7977.169,
   * `settings_storage_quota_enforcer.cc`).
   */
  const encoder = new TextEncoder();
  const sizeOf = (key: string, value: unknown) =>
    encoder.encode(key).length + encoder.encode(JSON.stringify(value) ?? "null").length;
  const exceeded = (resource: string) => new Error(`${resource} quota exceeded`);

  /**
   * Chrome's limits on `sync`'s writes, a bucket of each for each of `set`,
   * `remove` and `clear`, refilled whole as its time runs out, the minute's
   * taken first (**Read** in Chromium 152.0.7977.169, `quota_service.cc`
   * and `storage_api.cc`). Chrome counts an extension's writes; these count
   * this context's.
   */
  const clock = globalThis.performance;
  const now = clock.now.bind(clock);
  const limits = [
    {
      name: "MAX_WRITE_OPERATIONS_PER_MINUTE",
      tokens: MAX_WRITE_OPERATIONS_PER_MINUTE,
      ms: 60_000,
    },
    { name: "MAX_WRITE_OPERATIONS_PER_HOUR", tokens: MAX_WRITE_OPERATIONS_PER_HOUR, ms: 3_600_000 },
  ];
  const buckets = new Map<string, { tokens: number; until: number }>();
  const spend = (write: string) => {
    const at = now();
    for (const limit of limits) {
      const key = `${write} ${limit.name}`;
      let bucket = buckets.get(key);
      if (bucket === undefined || at > bucket.until) {
        bucket = { tokens: limit.tokens, until: at + limit.ms };
        buckets.set(key, bucket);
      }
      if (bucket.tokens <= 0) throw new Error(`This request exceeds the ${limit.name} quota.`);
      bucket.tokens -= 1;
    }
  };

  const syncItems = async () => pick(await native("get", [null]), isSyncKey, fromSync);
  const syncKeys = async () => (await storedKeys()).filter(isSyncKey).map(fromSync);

  const syncArea = {
    QUOTA_BYTES,
    QUOTA_BYTES_PER_ITEM,
    MAX_ITEMS,
    MAX_WRITE_OPERATIONS_PER_HOUR,
    MAX_WRITE_OPERATIONS_PER_MINUTE,
    MAX_SUSTAINED_WRITE_OPERATIONS_PER_MINUTE,
    get: method(SIGNATURES.get, optionalQuery, async (args) => {
      const query = args[0];
      if (query === undefined || query === null) return await syncItems();
      // Defaults stand for the items not kept, as Chrome merges what it found into them.
      const defaults = isItems(query) ? query : {};
      const keys = isItems(query) ? Object.keys(query) : keysOf(query);
      const found = pick(await native("get", [keys.map(toSync)]), isSyncKey, fromSync);
      return { ...defaults, ...found };
    }),
    getKeys: method(SIGNATURES.getKeys, none, syncKeys),
    getBytesInUse: method(SIGNATURES.getBytesInUse, optionalKeys, async (args) => {
      const items = await syncItems();
      const keys = args[0] === undefined || args[0] === null ? Object.keys(items) : keysOf(args[0]);
      return keys.reduce(
        (bytes, key) => (key in items ? bytes + sizeOf(key, items[key]) : bytes),
        0,
      );
    }),
    set: method(
      SIGNATURES.set,
      (args) => args.length === 1 && isItems(args[0]),
      async (args) => {
        spend("set");
        const given = isItems(args[0]) ? args[0] : {};
        // A property set to `undefined` is one left out, as Chrome's bindings take it.
        const entries = Object.entries(given).filter(([, value]) => value !== undefined);
        const sizes = new Map(
          Object.entries(await syncItems()).map(([key, value]) => [key, sizeOf(key, value)]),
        );
        for (const [key, value] of entries) {
          const size = sizeOf(key, value);
          if (size > QUOTA_BYTES_PER_ITEM) throw exceeded("Resource::kQuotaBytesPerItem");
          sizes.set(key, size);
        }
        if ([...sizes.values()].reduce((total, size) => total + size, 0) > QUOTA_BYTES)
          throw exceeded("Resource::kQuotaBytes");
        if (sizes.size > MAX_ITEMS) throw exceeded("Resource::kMaxItems");
        const stored: Items = {};
        for (const [key, value] of entries) stored[toSync(key)] = value;
        await native("set", [stored]);
      },
    ),
    remove: method(
      SIGNATURES.remove,
      (args) => args.length === 1 && isKeys(args[0]),
      async (args) => {
        spend("remove");
        await native("remove", [keysOf(args[0]).map(toSync)]);
      },
    ),
    clear: method(SIGNATURES.clear, none, async () => {
      spend("clear");
      const keys = (await storedKeys()).filter(isSyncKey);
      if (keys.length > 0) await native("remove", [keys]);
    }),
    setAccessLevel: method(
      SIGNATURES.setAccessLevel,
      (args) => args.length === 1,
      () => Promise.reject(new Error("This StorageArea is not available for setting access level")),
    ),
    onChanged: derived((changes, area) => (area === "local" ? told(syncChanges(changes)) : [])),
  };

  // ---------------------------------------------------------------------------
  // `managed`: what a policy sets, read-only, and empty where none does

  const readOnly = () => Promise.reject(new Error("This is a read-only store."));
  const managedArea = {
    get: method(SIGNATURES.get, optionalQuery, async (args) =>
      isItems(args[0]) ? { ...args[0] } : {},
    ),
    getKeys: method(SIGNATURES.getKeys, none, async () => []),
    getBytesInUse: method(SIGNATURES.getBytesInUse, optionalKeys, async () => 0),
    set: method(SIGNATURES.set, (args) => args.length === 1 && isItems(args[0]), readOnly),
    remove: method(SIGNATURES.remove, (args) => args.length === 1 && isKeys(args[0]), readOnly),
    clear: method(SIGNATURES.clear, none, readOnly),
    setAccessLevel: method(
      SIGNATURES.setAccessLevel,
      (args) => args.length === 1,
      async () => undefined,
    ),
    // No policy sets anything here, so nothing changes.
    onChanged: derived(() => []),
  };

  // ---------------------------------------------------------------------------
  // `storage`

  const onChanged = derived((changes, area) =>
    area === "local"
      ? [...told(ownChanges(changes), "local"), ...told(syncChanges(changes), "sync")]
      : [[changes, area]],
  );
  // In place, so `browser.storage`, the same object, has them too.
  for (const [name, value] of Object.entries({
    local: localArea,
    sync: syncArea,
    managed: managedArea,
    onChanged,
  }))
    Reflect.defineProperty(storage, name, { value, enumerable: true, configurable: true });
}
