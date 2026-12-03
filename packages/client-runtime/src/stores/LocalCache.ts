// SPDX-License-Identifier: AGPL-3.0-or-later
import { type EntryTarget, ReceivedEntry, RosterSnapshot, Sequence } from "@j3-bots/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Connection } from "../connection/Connection.ts";
import { targetKey } from "../presentation/targetKey.ts";
import { CacheStorage, type CachedRecordInfo, Lifecycle } from "../ports.ts";
import { waitFor } from "../Store.ts";

/** A conversation's newest entries as the device keeps them, oldest first, with the sequence they are current at. */
export const CachedConversation = Schema.Struct({
  sequence: Sequence,
  hasOlder: Schema.Boolean,
  entries: Schema.Array(ReceivedEntry),
});
export type CachedConversation = typeof CachedConversation.Type;

/**
 * Bumped whenever what a record holds changes shape in a way decoding would
 * not catch: a record of another format is passed over and removed.
 */
const FORMAT = 1;

const stored = <S extends Schema.Top>(value: S) =>
  Schema.fromJsonString(
    Schema.toCodecJson(Schema.Struct({ format: Schema.Literal(FORMAT), value })),
  );
const StoredRoster = stored(RosterSnapshot);
const StoredConversation = stored(CachedConversation);

/** The entries a conversation's record keeps at most: as many as the server's first frame sends. */
const CACHED_ENTRIES = 100;
/** The largest record, in UTF-16 code units: a conversation's is cut to its newest entries until it fits. */
const CACHED_RECORD_SIZE = 500_000;
/** The whole cache, in UTF-16 code units: the conversations written longest ago go first. */
export const CACHE_SIZE = 4_000_000;
/** The conversations the cache keeps at most, besides the roster. */
export const CACHED_CONVERSATIONS = 24;
/** How long a change waits before it is written, so a bot at work costs one write every few seconds. */
const WRITE_DELAY = "3 seconds";
/** How long opening a conversation waits for the device's copy before it asks the server alone. */
const READ_WAIT = "1 second";

const ROSTER_KEY = "roster";
const conversationKey = (target: EntryTarget) => `conversation:${targetKey(target)}`;

/**
 * What the client keeps on the device to show before the server answers:
 * the latest roster, and the newest entries of the conversations it showed
 * last (decision 0155). A cold start draws them at once, marked stale, and
 * the server's answer then resumes the roster from the version kept with it
 * (decision 0157), or replaces it where it cannot, and resumes each
 * conversation from the sequence kept with it, so it sends only what changed.
 *
 * It is a copy and never the truth: nothing is sent, marked read or decided
 * from it. Each record belongs to the pairing that wrote it. Only that
 * pairing's records are read; another's are removed as soon as this window
 * follows a pairing, and every record goes when the device has none, signed
 * out or refused. Within a pairing it keeps the roster and at most
 * `CACHED_CONVERSATIONS` conversations, `CACHED_ENTRIES` entries and
 * `CACHED_RECORD_SIZE` each, `CACHE_SIZE` in all, dropping those written
 * longest ago. Storage that fails costs the wait for the server, nothing more.
 */
export class LocalCache extends Context.Service<
  LocalCache,
  {
    /** The roster the device kept for the pairing this window follows, once it follows one; null for none. */
    readonly roster: Effect.Effect<RosterSnapshot | null>;
    /** Keeps the roster `capture` gives when it is written, a few seconds from now. */
    readonly keepRoster: (capture: () => RosterSnapshot | null) => void;
    /** What the device kept of `target` for the pairing this window follows; null for nothing. */
    readonly conversation: (target: EntryTarget) => Effect.Effect<CachedConversation | null>;
    /**
     * Keeps what `capture` gives of `target` when it is written, a few
     * seconds from now: its newest entries, as many as the bounds allow.
     */
    readonly keepConversation: (
      target: EntryTarget,
      capture: () => CachedConversation | null,
    ) => void;
  }
>()("@j3-bots/client-runtime/stores/LocalCache") {}

/** A conversation as a record, cut to its newest entries until it fits; null when not even one does. */
const encodeConversation = Effect.fn("LocalCache.encodeConversation")(function* (
  conversation: CachedConversation,
) {
  let entries = conversation.entries.slice(-CACHED_ENTRIES);
  let hasOlder = conversation.hasOlder || entries.length < conversation.entries.length;
  for (;;) {
    const text = yield* Schema.encodeEffect(StoredConversation)({
      format: FORMAT,
      value: { sequence: conversation.sequence, hasOlder, entries },
    });
    if (text.length <= CACHED_RECORD_SIZE) return text;
    if (entries.length <= 1) return null;
    entries = entries.slice(Math.ceil(entries.length / 2));
    hasOlder = true;
  }
});

/** The records to remove so that `owner`'s fit the bounds, and every record of another owner. */
export const overflow = (
  records: ReadonlyArray<CachedRecordInfo>,
  owner: string | null,
): ReadonlyArray<string> => {
  const gone: Array<string> = [];
  const kept: Array<CachedRecordInfo> = [];
  for (const record of records) {
    if (record.owner === owner) kept.push(record);
    else gone.push(record.key);
  }
  let size = 0;
  let conversations = 0;
  // The roster first, then the conversations written most recently.
  const order = kept.toSorted(
    (a, b) => Number(b.key === ROSTER_KEY) - Number(a.key === ROSTER_KEY) || b.savedAt - a.savedAt,
  );
  for (const record of order) {
    const conversation = record.key !== ROSTER_KEY;
    if (
      size + record.size > CACHE_SIZE ||
      (conversation && conversations >= CACHED_CONVERSATIONS)
    ) {
      gone.push(record.key);
      continue;
    }
    size += record.size;
    if (conversation) conversations += 1;
  }
  return gone;
};

/** A cache that keeps nothing, for a client that always waits for the server. */
export const noCache = Layer.succeed(
  CacheStorage,
  CacheStorage.of({
    read: Effect.fn("noCache.read")(() => Effect.succeed(null)),
    write: Effect.fn("noCache.write")(() => Effect.void),
    list: Effect.succeed([]),
    remove: Effect.fn("noCache.remove")(() => Effect.void),
    clear: Effect.void,
  }),
);

/** What does not encode is not kept, and says so. */
const unwritable = (error: Schema.SchemaError) =>
  Effect.logWarning("Something the client keeps on the device did not encode", error).pipe(
    Effect.as(null),
  );

export const layer = Layer.effect(
  LocalCache,
  Effect.gen(function* () {
    const storage = yield* CacheStorage;
    const connection = yield* Connection;
    const lifecycle = yield* Lifecycle;

    // What waits to be written, by key: the pairing it was kept under and how to read it then.
    const pending = new Map<
      string,
      { readonly owner: string; readonly encode: Effect.Effect<string | null> }
    >();
    const due = yield* Queue.sliding<void>(1);

    const keep = (key: string, encode: Effect.Effect<string | null>) => {
      const owner = connection.pairing.get();
      if (owner === null) return;
      pending.set(key, { owner, encode });
      Queue.offerUnsafe(due, undefined);
    };

    /** Removes what another pairing wrote and what is past the bounds; everything without a pairing. */
    const prune = Effect.suspend(() => {
      const owner = connection.pairing.get();
      return storage.list.pipe(
        Effect.flatMap((records) => {
          const gone = overflow(records, owner);
          return gone.length === 0 ? Effect.void : storage.remove(gone);
        }),
      );
    });

    const flush = Effect.gen(function* () {
      const writes = [...pending];
      pending.clear();
      for (const [key, { owner, encode }] of writes) {
        // Kept under a pairing that has since ended: it is not this one's to write.
        if (connection.pairing.get() !== owner) continue;
        const text = yield* encode;
        if (text === null) yield* storage.remove([key]);
        else yield* storage.write(key, owner, text);
      }
      yield* prune;
    }).pipe(
      Effect.catchTag("LocalStorageError", (error) =>
        Effect.logDebug("The device's cache could not be written", error),
      ),
    );

    // Writes a few seconds after the first change, or at once when the app goes to the background.
    const toBackground = lifecycle.changes.pipe(
      Stream.filter((state) => state === "background"),
      Stream.runHead,
    );
    yield* Queue.take(due).pipe(
      Effect.andThen(
        toBackground.pipe(
          Effect.asVoid,
          Effect.timeoutOrElse({ duration: WRITE_DELAY, orElse: () => Effect.void }),
        ),
      ),
      Effect.andThen(flush),
      Effect.forever,
      Effect.forkScoped,
    );

    // A pairing this window starts to follow drops what any other wrote; the
    // device having none at all drops everything.
    yield* Stream.callback<void>((queue) =>
      Effect.sync(() => {
        const unsubscribe = connection.state.subscribe(() => Queue.offerUnsafe(queue, undefined));
        Queue.offerUnsafe(queue, undefined);
        return unsubscribe;
      }).pipe(Effect.flatMap((unsubscribe) => Effect.addFinalizer(() => Effect.sync(unsubscribe)))),
    ).pipe(
      Stream.map(() => {
        const state = connection.state.get();
        if (state._tag === "unpaired") return "none";
        return connection.pairing.get() ?? "unknown";
      }),
      Stream.changes,
      Stream.runForEach((pairing) => {
        if (pairing === "unknown") return Effect.void;
        if (pairing === "none") pending.clear();
        return (pairing === "none" ? storage.clear : prune).pipe(
          Effect.catchTag("LocalStorageError", (error) =>
            Effect.logDebug("The device's cache could not be cleared", error),
          ),
        );
      }),
      Effect.forkScoped,
    );

    /** The value under `key` the pairing this window follows wrote, decoded; a record that does not decode goes. */
    const readOwn = Effect.fn("LocalCache.read")(
      function* <A>(key: string, decode: (text: string) => Effect.Effect<A, Schema.SchemaError>) {
        const pairing = yield* waitFor(connection.pairing, (now) => now !== null);
        const record = yield* storage.read(key);
        if (record === null || record.owner !== pairing) return null;
        const decoded = yield* decode(record.value).pipe(Effect.option);
        if (Option.isNone(decoded)) {
          yield* storage.remove([key]);
          return null;
        }
        return decoded.value;
      },
      Effect.catchTag("LocalStorageError", (error) =>
        Effect.logDebug("The device's cache could not be read", error).pipe(Effect.as(null)),
      ),
    );

    const conversation = Effect.fn("LocalCache.conversation")(
      (target: EntryTarget) =>
        readOwn(conversationKey(target), (text) =>
          Schema.decodeEffect(StoredConversation)(text).pipe(Effect.map((record) => record.value)),
        ),
      Effect.timeoutOption(READ_WAIT),
      Effect.map(Option.getOrNull),
    );

    return LocalCache.of({
      roster: readOwn(ROSTER_KEY, (text) =>
        Schema.decodeEffect(StoredRoster)(text).pipe(Effect.map((record) => record.value)),
      ),
      keepRoster: (capture) =>
        keep(
          ROSTER_KEY,
          Effect.suspend(() => {
            const roster = capture();
            if (roster === null) return Effect.succeed(null);
            return Schema.encodeEffect(StoredRoster)({ format: FORMAT, value: roster }).pipe(
              Effect.map((text) => (text.length <= CACHED_RECORD_SIZE ? text : null)),
              Effect.catch(unwritable),
            );
          }),
        ),
      conversation,
      keepConversation: (target, capture) =>
        keep(
          conversationKey(target),
          Effect.suspend(() => {
            const conversation = capture();
            if (conversation === null) return Effect.succeed(null);
            return encodeConversation(conversation).pipe(Effect.catch(unwritable));
          }),
        ),
    });
  }),
);
