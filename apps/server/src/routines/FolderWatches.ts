// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  BotId,
  DeviceId,
  FolderEntry,
  type FolderStopReason,
  type FolderTrigger,
  MAX_ATTACHMENT_SIZE,
  MAX_FOLDER_RUN_FILES,
  RoutineId,
  RoutineStep,
  RoutineTrigger,
} from "@j3-bots/contracts";
import type { FolderHost } from "@j3-bots/folders";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { Entries } from "../entries/Entries.ts";
import { FolderHosts } from "../folders/FolderHosts.ts";
import { Folders } from "../folders/Folders.ts";
import { writeInPlace } from "../home/inPlace.ts";
import { Ids } from "../Ids.ts";
import { Layout } from "../Layout.ts";
import { ChangeLog } from "../persistence/ChangeLog.ts";
import { json, Time, timeText } from "../persistence/columns.ts";
import { transactional } from "../persistence/transaction.ts";
import { inboxPath } from "../turns/inbox.ts";
import { CatchUpNote } from "../turns/model.ts";
import { Signals } from "../turns/Signals.ts";
import { HOLD_STILL_MS, lastListing, look, type Watched } from "./folderArrivals.ts";
import { FolderRunDataJson, type RunFile } from "./folderRuns.ts";
import { RoutineRuns } from "./RoutineRuns.ts";

/** How often a folder is looked at with no notice from its computer. */
const LOOK_EVERY = Duration.minutes(1);

/** A run starts this long after the last file of its batch arrived. */
const BATCH_AFTER = Duration.seconds(10);

/** How many folders are looked at at once. */
const LOOKS_AT_ONCE = 4;

/** How long the loop waits after a pass failed before it looks again. */
const AFTER_FAILURE = Duration.seconds(30);

/**
 * What a watch is kept for: its folder and the names it wants, not the words
 * it is shown in. A watch starts afresh when its routine's trigger gets
 * another key.
 */
export const folderTriggerKey = (trigger: FolderTrigger): string =>
  JSON.stringify([
    trigger.folderId,
    [...new Set(trigger.patterns.map((pattern) => pattern.toLowerCase()))].toSorted(),
  ]);

const Settling = Schema.Struct({ ...FolderEntry.fields, seenAt: Schema.Number });

/** When files arrived while nothing looked: as the server or the computer's app came back. */
const Found = Schema.NullOr(Schema.Literals(["server-start", "app-return"]));
type Found = typeof Found.Type;

/** The files that arrived and wait for a run: at most a run's worth, and how many more. */
const Batch = Schema.Struct({
  files: Schema.Array(FolderEntry),
  more: Schema.Number,
  found: Found,
});
type Batch = typeof Batch.Type;

const ListingJson = json(Schema.Array(FolderEntry));
const SettlingJson = json(Schema.Array(Settling));
const BatchJson = json(Batch);

const WatchRow = Schema.Struct({
  routine_id: RoutineId,
  bot_id: BotId,
  name: Schema.String,
  trigger_json: json(RoutineTrigger),
  steps_json: Schema.NullOr(json(Schema.Array(RoutineStep))),
  trigger_key: Schema.String,
  state: Schema.Literals(["watching", "waiting", "stopped"]),
  listing_json: Schema.NullOr(ListingJson),
  digest: Schema.NullOr(Schema.String),
  settling_json: Schema.NullOr(SettlingJson),
  batch_json: Schema.NullOr(Schema.String),
  batch_at: Schema.NullOr(Time),
  updated_at: Schema.String,
  /** The folder's, null once the person removed it. */
  folder_id: Schema.NullOr(Schema.String),
  folder_device: Schema.NullOr(DeviceId),
  folder_path: Schema.NullOr(Schema.String),
});
type WatchRow = typeof WatchRow.Type;

/** A watch as one look holds it: its row, its trigger, and its folder, while it is given. */
interface Watch {
  readonly row: WatchRow;
  readonly trigger: FolderTrigger;
  readonly folder: Option.Option<{ readonly device: DeviceId | null; readonly path: string }>;
}

const watchOf = (row: WatchRow): Option.Option<Watch> =>
  row.trigger_json._tag === "folder"
    ? Option.some({
        row,
        trigger: row.trigger_json,
        folder:
          row.folder_id === null || row.folder_path === null
            ? Option.none()
            : Option.some({ device: row.folder_device, path: row.folder_path }),
      })
    : Option.none();

/** Where the watch stood after its last look. */
const watchedOf = (row: WatchRow): Watched => ({
  known: row.listing_json,
  settling: row.settling_json ?? [],
});

/** A host's folders, as their notices are listened to: `server`, or a device's id. */
const hostKey = (device: DeviceId | null): string => device ?? "server";

const decodeBatch = Schema.decodeUnknownOption(BatchJson);
const encodeBatch = Schema.encodeEffect(BatchJson);
const encodeListing = Schema.encodeEffect(ListingJson);
const encodeSettling = Schema.encodeEffect(SettlingJson);
const encodeRun = Schema.encodeEffect(FolderRunDataJson);
const encodeNote = Schema.encodeEffect(json(CatchUpNote));

/** Why a host's refusal stops a watch, or none for a computer that is away. */
const stopFor = (reason: "not-given" | "gone" | "too-many" | "closed"): FolderStopReason | null => {
  switch (reason) {
    case "not-given":
      return "not-given";
    case "gone":
      return "folder-gone";
    case "too-many":
      return "too-many-files";
    case "closed":
      return null;
  }
};

/**
 * The folder watches routines run on (decision 0130, `docs/architecture/server.md`,
 * "Folder watches"). One loop looks at each watch's folder through the
 * computer that has it, when that computer says the folder changed and
 * every minute, and keeps what the folder held. A new file that holds still
 * joins a batch, which runs the routine ten seconds after its last file,
 * with a copy of each in the bot's workspace. A watch whose computer is away
 * waits for it; one that cannot go on is stopped, which pauses its routine,
 * the conversation records and the bot is told at its next turn.
 */
export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const transaction = transactional(sql);
    const hosts = yield* FolderHosts;
    const folders = yield* Folders;
    const runs = yield* RoutineRuns;
    const changes = yield* ChangeLog;
    const entries = yield* Entries;
    const ids = yield* Ids;
    const signals = yield* Signals;
    const layout = yield* Layout;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const nudges = yield* Queue.sliding<void>(1);
    const nudge = Queue.offer(nudges, undefined).pipe(Effect.asVoid);
    /**
     * The watches not looked at since their computer came, the server's
     * start included, with what files found then are found as: kept while
     * a file found then still settles.
     */
    const returning = new Map<RoutineId, Found>();
    const notices = yield* FiberMap.make<string>();
    /** What each host's notices stream listens to now, by `hostKey`. */
    const listened = new Map<string, string>();

    const SELECT = sql.literal(`
      SELECT w.routine_id, r.bot_id, r.name, r.trigger_json, r.steps_json, w.trigger_key, w.state,
        w.listing_json, w.digest, w.settling_json, w.batch_json, w.batch_at, w.updated_at,
        f.id AS folder_id, f.device_id AS folder_device, f.path AS folder_path
      FROM routine_folder_watches w JOIN routines r ON r.id = w.routine_id
      LEFT JOIN folders f ON f.id = json_extract(r.trigger_json, '$.folderId')
    `);
    const activeRows = SqlSchema.findAll({
      Request: Schema.Void,
      Result: WatchRow,
      execute: () => sql`${SELECT} WHERE r.enabled = 1 AND w.state <> 'stopped'`,
    });
    const dueRows = SqlSchema.findAll({
      Request: Schema.String,
      Result: WatchRow,
      execute: (until) => sql`
        ${SELECT}
        WHERE r.enabled = 1 AND w.state <> 'stopped' AND w.next_at <= ${until}
        ORDER BY w.next_at
      `,
    });
    const batchRows = SqlSchema.findAll({
      Request: Schema.String,
      Result: WatchRow,
      execute: (until) => sql`
        ${SELECT}
        WHERE r.enabled = 1 AND w.state <> 'stopped' AND w.batch_at <= ${until}
      `,
    });
    const watchRow = SqlSchema.findOneOption({
      Request: RoutineId,
      Result: WatchRow,
      execute: (routineId) => sql`${SELECT} WHERE w.routine_id = ${routineId}`,
    });

    /**
     * The watch's row as this look read it, still: a change of its routine
     * since (a new trigger, a pause, a resume) makes what the look found
     * stale, and nothing of it is kept.
     */
    const stillAsRead = (watch: Watch) =>
      Effect.map(watchRow(watch.row.routine_id), (row) =>
        Option.filter(
          row,
          (current) =>
            current.updated_at === watch.row.updated_at &&
            current.trigger_key === watch.row.trigger_key,
        ),
      ).pipe(Effect.orDie);

    /** Records a change of where a watch stands, so clients show it. */
    const recorded = (watch: Watch) =>
      changes.record({ _tag: "routines", botId: watch.row.bot_id }, watch.row.routine_id);

    /**
     * Stops a watch that still stands as the look read it, for `reason`: it
     * pauses its routine, which shows why; its conversation records it; and
     * the bot is told at its next turn. Files waiting to run are dropped.
     */
    const stop = Effect.fn("FolderWatches.stop")(function* (
      watch: Watch,
      reason: FolderStopReason,
    ) {
      returning.delete(watch.row.routine_id);
      yield* transaction(
        Effect.gen(function* () {
          if (Option.isNone(yield* stillAsRead(watch))) return;
          const now = yield* DateTime.now;
          const at = timeText(now);
          const { routine_id: routineId, bot_id: botId } = watch.row;
          yield* sql`
            UPDATE routine_folder_watches
            SET state = 'stopped', wait_reason = NULL, stop_reason = ${reason}, state_since = ${at},
              settling_json = NULL, batch_json = NULL, batch_at = NULL, updated_at = ${at}
            WHERE routine_id = ${routineId}
          `;
          yield* sql`
            UPDATE routines SET enabled = 0, next_run_at = NULL, updated_at = ${at}
            WHERE id = ${routineId}
          `;
          yield* recorded(watch);
          const entry = yield* entries.append({
            target: { _tag: "conversation", botId },
            entry: {
              _tag: "watch-routine-change",
              author: { _tag: "system" },
              routineId,
              name: watch.row.name,
              change: "stopped",
              ...(watch.row.steps_json === null ? {} : { steps: watch.row.steps_json }),
              trigger: watch.trigger,
              stopped: reason,
            },
          });
          const note = {
            _tag: "watch-stopped",
            routine: watch.row.name,
            routineId,
            at: now,
            reason,
          } as const;
          yield* sql`
            INSERT INTO catch_up_notes (id, bot_id, text, created_at, note_json, source_position)
            VALUES (
              ${yield* ids.make("note")}, ${botId}, ${watch.row.name}, ${at},
              ${yield* encodeNote(note)},
              (SELECT position FROM entries WHERE id = ${entry.id})
            )
          `;
        }),
      ).pipe(Effect.orDie);
    });

    /** A watch whose computer's app is not linked: it looks again once the app is, or in a minute. */
    const away = Effect.fn("FolderWatches.away")(function* (watch: Watch) {
      yield* transaction(
        Effect.gen(function* () {
          if (Option.isNone(yield* stillAsRead(watch))) return;
          const now = yield* DateTime.now;
          const at = timeText(now);
          const since = watch.row.state === "waiting" ? sql`state_since` : sql`${at}`;
          yield* sql`
            UPDATE routine_folder_watches
            SET state = 'waiting', wait_reason = 'computer-away', state_since = ${since},
              next_at = ${timeText(DateTime.addDuration(now, LOOK_EVERY))}, updated_at = ${at}
            WHERE routine_id = ${watch.row.routine_id}
          `;
          if (watch.row.state !== "waiting") yield* recorded(watch);
        }),
      ).pipe(Effect.orDie);
    });

    /** One look at a watch's folder that is due. */
    const check = Effect.fn("FolderWatches.check")(function* (watch: Watch) {
      if (Option.isNone(watch.folder)) return yield* stop(watch, "folder-removed");
      const folder = watch.folder.value;
      const host = yield* hosts.of(folder.device);
      if (Option.isNone(host)) return yield* away(watch);
      const listed = yield* host.value.list(folder.path, watch.row.digest).pipe(Effect.result);
      if (listed._tag === "Failure") {
        const reason = stopFor(listed.failure.reason);
        return yield* reason === null ? away(watch) : stop(watch, reason);
      }
      const watched = watchedOf(watch.row);
      const now = yield* DateTime.now;
      const entries =
        listed.success._tag === "listed" ? listed.success.entries : lastListing(watched);
      const looked = look(watched, entries, watch.trigger.patterns, DateTime.toEpochMillis(now));
      const { routine_id: routineId } = watch.row;
      // Not looked at since its computer came: what it finds arrived meanwhile.
      const found = returning.get(routineId) ?? null;
      if (looked.settling.length === 0) returning.delete(routineId);
      yield* transaction(
        Effect.gen(function* () {
          if (Option.isNone(yield* stillAsRead(watch))) return;
          const at = timeText(now);
          const waiting = Option.getOrUndefined(
            Option.flatMap(Option.fromNullishOr(watch.row.batch_json), decodeBatch),
          );
          const arrived = looked.arrived;
          const batch: Batch | undefined =
            arrived.length === 0
              ? waiting
              : (() => {
                  const files = [...(waiting?.files ?? []), ...arrived];
                  return {
                    files: files.slice(0, MAX_FOLDER_RUN_FILES),
                    more: (waiting?.more ?? 0) + Math.max(0, files.length - MAX_FOLDER_RUN_FILES),
                    found: waiting?.found ?? found,
                  };
                })();
          const batchAt =
            arrived.length > 0
              ? sql`${timeText(DateTime.addDuration(now, BATCH_AFTER))}`
              : sql`batch_at`;
          const last = arrived.at(-1);
          const lastFile =
            last === undefined ? sql`` : sql`last_file = ${last.name}, last_file_at = ${at},`;
          const nextAt = DateTime.addDuration(
            now,
            looked.settling.length > 0 ? Duration.millis(HOLD_STILL_MS) : LOOK_EVERY,
          );
          const digest =
            listed.success._tag === "listed" ? listed.success.digest : watch.row.digest;
          const stateSince = watch.row.state === "watching" ? sql`state_since` : sql`${at}`;
          yield* sql`
            UPDATE routine_folder_watches
            SET state = 'watching', wait_reason = NULL, state_since = ${stateSince}, ${lastFile}
              listing_json = ${yield* encodeListing(looked.known)}, digest = ${digest},
              settling_json = ${
                looked.settling.length === 0 ? null : yield* encodeSettling(looked.settling)
              },
              batch_json = ${batch === undefined ? null : yield* encodeBatch(batch)},
              batch_at = ${batch === undefined ? null : batchAt},
              next_at = ${timeText(nextAt)}, updated_at = ${at}
            WHERE routine_id = ${routineId}
          `;
          if (watch.row.state !== "watching" || arrived.length > 0) yield* recorded(watch);
        }),
      ).pipe(Effect.orDie);
    });

    /**
     * Copies `file` from the watch's folder into the bot's `files/inbox/`,
     * through the containment check of every private write: what was copied,
     * or that it is too large, or gone. None when the computer went away,
     * and the batch waits for it.
     */
    const copied = Effect.fn("FolderWatches.copied")(function* (
      watch: Watch,
      host: FolderHost,
      folder: { readonly device: DeviceId | null; readonly path: string },
      file: FolderEntry,
    ): Effect.fn.Return<Option.Option<RunFile>> {
      const large = {
        _tag: "large",
        name: file.name,
        size: file.size,
        path: folder.device === null ? path.join(folder.path, file.name) : null,
      } as const;
      if (file.size > MAX_ATTACHMENT_SIZE) return Option.some(large);
      const relative = inboxPath({ id: yield* ids.make("file"), name: file.name });
      const target = path.join(layout.workspace(watch.row.bot_id), relative);
      let size = 0;
      const bytes = host.read(folder.path, file.name).pipe(
        Stream.mapEffect((piece) => {
          size += piece.length;
          return size > MAX_ATTACHMENT_SIZE ? Effect.fail("large" as const) : Effect.succeed(piece);
        }),
      );
      const written = yield* Effect.gen(function* () {
        const place = yield* layout.writable(path.dirname(target));
        yield* fs.makeDirectory(place, { recursive: true });
        yield* writeInPlace(path.join(place, path.basename(target)), false, bytes);
      }).pipe(Effect.result);
      if (written._tag === "Success") {
        return Option.some({ _tag: "copied", name: file.name, size, copy: relative } as const);
      }
      yield* fs.remove(target, { force: true }).pipe(Effect.ignore);
      const failure = written.failure;
      if (failure === "large") return Option.some(large);
      if (failure._tag === "FolderHostError") {
        return failure.reason === "closed"
          ? Option.none()
          : Option.some({ _tag: "gone", name: file.name } as const);
      }
      // The bot's workspace cannot take it now: the run says it could not be copied.
      yield* Effect.logWarning("A folder's file could not be copied into a bot's workspace", {
        cause: failure._tag,
      });
      return Option.some({ _tag: "gone", name: file.name } as const);
    });

    /**
     * Runs the routine of a batch that is due, once its previous run has
     * ended: each file copied first, then the run started and the batch
     * cleared in one transaction. When a routine is past its runs per minute,
     * when it may run again.
     */
    const runBatch = Effect.fn("FolderWatches.runBatch")(function* (watch: Watch) {
      const batch = Option.getOrUndefined(
        Option.flatMap(Option.fromNullishOr(watch.row.batch_json), decodeBatch),
      );
      if (batch === undefined || Option.isNone(watch.folder)) return Option.none<DateTime.Utc>();
      const going = yield* sql`
        SELECT 1 FROM routine_runs WHERE routine_id = ${watch.row.routine_id} AND status = 'running'
      `.pipe(Effect.orDie);
      if (going.length > 0) return Option.none<DateTime.Utc>();
      const folder = watch.folder.value;
      const host = yield* hosts.of(folder.device);
      if (Option.isNone(host)) return Option.none<DateTime.Utc>();
      const files: Array<RunFile> = [];
      for (const file of batch.files) {
        const one = yield* copied(watch, host.value, folder, file);
        if (Option.isNone(one)) return Option.none<DateTime.Utc>();
        files.push(one.value);
      }
      const data = yield* encodeRun({
        folder: watch.trigger.folder,
        computer: watch.trigger.computerName,
        files,
        more: batch.more,
        found: batch.found,
      }).pipe(Effect.orDie);
      return yield* transaction(
        Effect.gen(function* () {
          const [row] = yield* sql<{ readonly batch_json: string | null }>`
            SELECT batch_json FROM routine_folder_watches WHERE routine_id = ${watch.row.routine_id}
          `;
          // A batch that changed meanwhile, or is gone, runs from what it holds next time.
          if (row?.batch_json !== watch.row.batch_json) return Option.none<DateTime.Utc>();
          const started = yield* runs.triggered(
            { id: watch.row.routine_id, botId: watch.row.bot_id },
            data,
            files.map((file) => file.name),
          );
          switch (started._tag) {
            case "busy":
              return Option.none<DateTime.Utc>();
            case "limited":
              return Option.some(started.until);
            case "started":
              yield* sql`
                UPDATE routine_folder_watches SET batch_json = NULL, batch_at = NULL
                WHERE routine_id = ${watch.row.routine_id}
              `;
              yield* sql.afterCommit(signals.routines.fire);
              return Option.none<DateTime.Utc>();
          }
        }),
      ).pipe(Effect.orDie);
    });

    /** Listens to the notices of each host's folders that are watched, anew when they change. */
    const listen = Effect.fn("FolderWatches.listen")(function* (watches: ReadonlyArray<Watch>) {
      const byHost = new Map<string, { device: DeviceId | null; paths: Set<string> }>();
      for (const watch of watches) {
        if (Option.isNone(watch.folder)) continue;
        const { device, path: folderPath } = watch.folder.value;
        const key = hostKey(device);
        const entry = byHost.get(key) ?? { device, paths: new Set<string>() };
        entry.paths.add(folderPath);
        byHost.set(key, entry);
      }
      for (const key of listened.keys()) {
        if (!byHost.has(key)) {
          listened.delete(key);
          yield* FiberMap.remove(notices, key);
        }
      }
      for (const [key, { device, paths }] of byHost) {
        // No path holds a NUL, so joined by one they stand apart.
        const signature = [...paths].toSorted().join("\0");
        if (listened.get(key) === signature) continue;
        const host = yield* hosts.of(device);
        if (Option.isNone(host)) continue;
        listened.set(key, signature);
        yield* FiberMap.run(
          notices,
          key,
        )(
          host.value.changes([...paths]).pipe(
            Stream.runForEach((changed) => lookSoon(device, changed)),
            Effect.ignore,
            // A stream that ended, as its computer went, is listened to anew once it is back.
            Effect.ensuring(
              Effect.sync(() => {
                if (listened.get(key) === signature) listened.delete(key);
              }),
            ),
          ),
        );
      }
    });

    /** Looks at the watches on a folder now, as its computer said it may have changed. */
    const lookSoon = Effect.fn("FolderWatches.lookSoon")(function* (
      device: DeviceId | null,
      folderPath: string,
    ) {
      const at = timeText(yield* DateTime.now);
      yield* sql`
          UPDATE routine_folder_watches SET next_at = ${at}
          WHERE next_at > ${at} AND routine_id IN (
            SELECT r.id FROM routines r JOIN folders f
              ON f.id = json_extract(r.trigger_json, '$.folderId')
            WHERE f.path = ${folderPath} AND f.device_id IS ${device}
          )
        `;
      yield* nudge;
    }, Effect.orDie);

    /**
     * Looks at every watch that is due, then runs each batch that is due.
     * When the next look or batch is due, or a routine may run again.
     */
    const pass = Effect.gen(function* () {
      const now = yield* DateTime.now;
      const until = timeText(now);
      const active = (yield* activeRows(undefined)).flatMap((row) => Option.toArray(watchOf(row)));
      yield* listen(active);
      const due = (yield* dueRows(until)).flatMap((row) => Option.toArray(watchOf(row)));
      yield* Effect.forEach(due, check, { concurrency: LOOKS_AT_ONCE, discard: true });
      const batches = (yield* batchRows(until)).flatMap((row) => Option.toArray(watchOf(row)));
      let retry: DateTime.Utc | null = null;
      for (const watch of batches) {
        const limited = yield* runBatch(watch);
        if (
          Option.isSome(limited) &&
          (retry === null || DateTime.isLessThan(limited.value, retry))
        ) {
          retry = limited.value;
        }
      }
      const [next] = yield* sql<{
        readonly look: string | null;
        readonly batch: string | null;
      }>`
        SELECT MIN(w.next_at) AS look, MIN(w.batch_at) AS batch
        FROM routine_folder_watches w JOIN routines r ON r.id = w.routine_id
        WHERE r.enabled = 1 AND w.state <> 'stopped'
      `;
      return [
        retry,
        ...[next?.look, next?.batch].map((at) => (at == null ? null : DateTime.makeUnsafe(at))),
      ].filter((at): at is DateTime.Utc => at !== null);
    }).pipe(Effect.orDie);

    // Every watch is looked at first as if its computer had just come: the server started.
    for (const row of yield* activeRows(undefined).pipe(Effect.orDie)) {
      returning.set(row.routine_id, row.folder_device === null ? "server-start" : "app-return");
    }

    const changed = yield* changes.subscribe;
    yield* Stream.fromSubscription(changed).pipe(
      Stream.filter((scope) => scope._tag === "routines"),
      Stream.runForEach(() => nudge),
      Effect.forkScoped,
    );
    // A folder removed stops its watches at once.
    yield* folders.changes.pipe(
      Stream.runForEach(() => nudge),
      Effect.forkScoped,
    );
    // A computer whose app links again is looked at now, and what arrived meanwhile is found as such.
    yield* hosts.changes.pipe(
      Stream.runForEach((device) =>
        Effect.gen(function* () {
          const rows = yield* activeRows(undefined).pipe(Effect.orDie);
          const at = timeText(yield* DateTime.now);
          for (const row of rows) {
            if (row.folder_device !== device) continue;
            returning.set(row.routine_id, "app-return");
            yield* sql`
              UPDATE routine_folder_watches SET next_at = ${at} WHERE routine_id = ${row.routine_id}
            `.pipe(Effect.orDie);
          }
          listened.delete(hostKey(device));
          yield* FiberMap.remove(notices, hostKey(device));
          yield* nudge;
        }),
      ),
      Effect.forkScoped,
    );

    // A look after every change of routines (a watch set, a run ended),
    // when a folder's computer tells, when the next look or batch is due,
    // and every `LOOK_EVERY`.
    yield* Effect.gen(function* () {
      yield* Queue.poll(nudges);
      const wakes = yield* pass;
      const now = yield* DateTime.now;
      const until = wakes.reduce(
        (soonest, at) =>
          Duration.min(
            soonest,
            Duration.millis(Math.max(0, DateTime.toEpochMillis(at) - DateTime.toEpochMillis(now))),
          ),
        LOOK_EVERY,
      );
      yield* Queue.take(nudges).pipe(Effect.timeout(until), Effect.ignore);
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.logError(
          "Folder watches could not be looked at; they are looked at again",
          cause,
        ).pipe(Effect.andThen(Effect.sleep(AFTER_FAILURE))),
      ),
      Effect.forever,
      Effect.forkScoped,
    );
  }),
);
