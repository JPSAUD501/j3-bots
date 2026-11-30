// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  AppRecordId,
  type AppWriteOp,
  type AppWriteRefusal,
  type BotAppId,
  type BotAppLibrary,
  type BotAppSummary,
  type BotAppVersion,
  type BotAppView,
} from "@j3-bots/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as DateTime from "effect/DateTime";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { Connection } from "../connection/Connection.ts";
import { Actions, type IntentResult, intentResult } from "../intents/Actions.ts";
import { Cell, type Readable } from "../Store.ts";
import {
  type AppDataEvent,
  type AppDataModel,
  type AppViewRecord,
  applyFrame,
  applyOutcome,
  diffViews,
  emptyAppData,
  type PendingWrite,
  viewOf,
} from "./appData.ts";
import { makeKeyed } from "./keyed.ts";
import { Roster } from "./Roster.ts";
import { loading, markStale, ready, type Synced } from "./synced.ts";

/** A version of an app to draw, or why there is none. */
export type AppOpenResult =
  | { readonly _tag: "opened"; readonly view: BotAppView }
  /** The app, or that version of it, is gone: deleted, or never there. */
  | { readonly _tag: "gone" }
  /** It could not be read now: the device is not paired, or the server failed. */
  | { readonly _tag: "failed" };

/**
 * How a write of the operator's from an app ended: applied, with each record
 * as it is now; refused, with why (`AppWriteRefusal`); or failed, never
 * answered, when the device is no longer paired or the server failed.
 */
export type AppWriteResult =
  | {
      readonly _tag: "applied";
      readonly records: ReadonlyArray<AppViewRecord>;
      readonly removed: ReadonlyArray<AppRecordId>;
    }
  | { readonly _tag: "refused"; readonly reason: AppWriteRefusal; readonly detail: string }
  | { readonly _tag: "failed" };

/**
 * Where an app's records stand here. `loading` until the first frame;
 * `live` while the subscription runs; `offline` while it waits for a socket,
 * drawing what it last had; `gone` once the app is deleted.
 */
export interface AppDataState {
  readonly phase: "loading" | "live" | "offline" | "gone";
  /** As the app draws them, this device's writes on their way over them (`viewOf`). */
  readonly records: ReadonlyMap<AppRecordId, AppViewRecord>;
}

/** One app's records, live while held, and the operator's writes to them. */
export interface AppData {
  readonly state: Readable<AppDataState>;
  /** Calls `listener` with each change of the records as drawn. Returns the function that stops it. */
  readonly onChange: (listener: (event: AppDataEvent) => void) => () => void;
  /**
   * Writes `ops` from `version` of the app, drawn at once as if applied. Sent
   * again with the same command id on each new socket until answered, one
   * write of the app at a time and in the order made: offline, it waits.
   * Refused, it is undone. It goes on, and its answer is drawn, when the app
   * is no longer held.
   */
  readonly write: (
    version: number,
    ops: ReadonlyArray<AppWriteOp>,
  ) => Effect.Effect<AppWriteResult>;
}

/** What `update` changes of an app. Fields left out keep their value. */
export interface AppChanges {
  /** Pins it at the end of the Pinned strip, or unpins it. */
  readonly pinned?: boolean;
  /** Archiving unpins it; an archived app takes no writes. */
  readonly archived?: boolean;
}

/**
 * The person's bot apps (decision 0131): the library, live on every socket
 * of a server whose roster snapshot says it has them, from the moment a
 * window first reads it; each app's versions and records; and the person's
 * changes to them.
 */
export class BotApps extends Context.Service<
  BotApps,
  {
    /** Whether the server keeps bot apps: only then are they shown. */
    readonly supported: Readable<boolean>;
    /**
     * Every app, archived ones too, most recently published first. Followed
     * from its first read or watch on, for as long as the client runs: a
     * window that draws no app never asks the server for it.
     */
    readonly library: Readable<Synced<BotAppLibrary>>;
    /** A version of an app to draw, the current one without `version`. */
    readonly open: (appId: BotAppId, version?: number) => Effect.Effect<AppOpenResult>;
    /** The versions the server keeps, newest first. */
    readonly versions: (
      appId: BotAppId,
    ) => Effect.Effect<IntentResult<ReadonlyArray<BotAppVersion>>>;
    readonly update: (appId: BotAppId, changes: AppChanges) => Effect.Effect<IntentResult>;
    /** Deletes the app, its versions and its records. */
    readonly remove: (appId: BotAppId) => Effect.Effect<IntentResult>;
    /**
     * Publishes `version` again as the newest. When it `restoresData`, the
     * records come back as they were then, and what changed since is lost.
     */
    readonly restore: (
      appId: BotAppId,
      version: number,
    ) => Effect.Effect<IntentResult<BotAppSummary>>;
    /** The app's records, live until the scope closes. Two holders share one subscription. */
    readonly data: (appId: BotAppId) => Effect.Effect<AppData, never, Scope.Scope>;
  }
>()("@j3-bots/client-runtime/stores/BotApps") {}

/** A record id this device chooses for a creation that names none: `rec_` and 19 of [0-9a-z]. */
const recordIdOf = (bytes: Uint8Array): AppRecordId => {
  const value = bytes.reduce((sum, byte) => (sum << 8n) | BigInt(byte), 0n);
  return AppRecordId.make(`rec_${value.toString(36).padStart(19, "0")}`);
};

/** One app's records while held: the model, and its listeners. */
interface Held {
  model: AppDataModel;
  /** Draws the records again, after the model or the pending writes changed. */
  readonly redraw: (local: boolean) => void;
}

export const layer = Layer.effect(
  BotApps,
  Effect.gen(function* () {
    const connection = yield* Connection;
    const actions = yield* Actions;
    const roster = yield* Roster;
    const random = yield* SecureRandom.SecureRandom;
    const scope = yield* Scope.Scope;
    const context = yield* Effect.context<never>();
    const library = new Cell<Synced<BotAppLibrary>>(loading);

    const followLibrary = connection.eachSession((client) =>
      // An older server keeps no apps: nothing is asked of it.
      roster.appsOn(client).pipe(
        Effect.andThen((has) =>
          has
            ? client["apps.subscribe"]().pipe(
                Stream.runForEach((next) => Effect.sync(() => library.set(ready(next)))),
              )
            : Effect.void,
        ),
        Effect.ensuring(Effect.sync(() => library.update(markStale))),
      ),
    );
    let followed = false;
    // A read may come while a screen draws: the subscription starts after it returns.
    const follow = () => {
      if (followed) return;
      followed = true;
      Effect.runForkWith(context)(Effect.forkIn(followLibrary, scope));
    };
    const libraryRead: Readable<Synced<BotAppLibrary>> = {
      get: () => {
        follow();
        return library.get();
      },
      subscribe: (listener) => {
        follow();
        return library.subscribe(listener);
      },
    };

    // Kept apart from the records held, so a write outlives the screen that made it.
    const pending = new Map<BotAppId, ReadonlyArray<PendingWrite>>();
    const sending = new Map<BotAppId, Semaphore.Semaphore>();
    const held = new Map<BotAppId, Held>();

    const setPending = (appId: BotAppId, next: ReadonlyArray<PendingWrite>) => {
      if (next.length === 0) pending.delete(appId);
      else pending.set(appId, next);
    };

    const openStore = (appId: BotAppId) =>
      Effect.sync(() => {
        const listeners = new Set<(event: AppDataEvent) => void>();
        const state = new Cell<AppDataState>({
          phase: "loading",
          records: viewOf(emptyAppData, pending.get(appId) ?? []),
        });
        const entry: Held = {
          model: emptyAppData,
          redraw: (local) => {
            const before = state.get();
            const records = viewOf(entry.model, pending.get(appId) ?? []);
            const event = diffViews(before.records, records, local);
            state.set({ ...before, records });
            if (event.upsert.length > 0 || event.remove.length > 0) {
              for (const listener of listeners) listener(event);
            }
          },
        };
        const phase = (next: AppDataState["phase"]) => {
          const current = state.get();
          if (current.phase !== next && current.phase !== "gone")
            state.set({ ...current, phase: next });
        };
        held.set(appId, entry);

        const follow = connection.eachSession((client) =>
          client["app.data.subscribe"]({ appId, after: entry.model.sequence }).pipe(
            Stream.runForEach((frame) =>
              Effect.sync(() => {
                entry.model = applyFrame(entry.model, frame);
                entry.redraw(false);
                phase("live");
              }),
            ),
            Effect.ensuring(Effect.sync(() => phase("offline"))),
          ),
        );
        const run = follow.pipe(
          Effect.catchTag("NotFound", () => Effect.sync(() => phase("gone"))),
        );

        const value: AppData = {
          state,
          onChange: (listener) => {
            listeners.add(listener);
            return () => {
              listeners.delete(listener);
            };
          },
          write: (version, ops) => write(appId, version, ops),
        };
        return {
          value,
          run,
          close: () => {
            if (held.get(appId) === entry) held.delete(appId);
          },
        };
      });

    const stores = makeKeyed(scope, (appId: BotAppId) => appId, openStore);

    const withIds = (ops: ReadonlyArray<AppWriteOp>) =>
      Effect.forEach(ops, (op) =>
        op.op === "create" && op.id === undefined
          ? Effect.map(random.randomBytes(12), (bytes): AppWriteOp => ({
              ...op,
              id: recordIdOf(bytes),
            }))
          : Effect.succeed(op),
      );

    const write = Effect.fn("BotApps.write")(function* (
      appId: BotAppId,
      version: number,
      ops: ReadonlyArray<AppWriteOp>,
    ) {
      const commandId = yield* actions.commandId;
      const made: PendingWrite = {
        commandId,
        version,
        ops: yield* withIds(ops),
        at: yield* DateTime.now,
      };
      setPending(appId, [...(pending.get(appId) ?? []), made]);
      held.get(appId)?.redraw(true);

      const lock = sending.get(appId) ?? Semaphore.makeUnsafe(1);
      sending.set(appId, lock);
      const settle = (exit: Exit.Exit<AppWriteResult>) =>
        Effect.sync((): AppWriteResult => {
          const result: AppWriteResult = Exit.isSuccess(exit) ? exit.value : { _tag: "failed" };
          const store = held.get(appId);
          if (store !== undefined && result._tag === "applied") {
            store.model = applyOutcome(store.model, result);
          }
          setPending(
            appId,
            (pending.get(appId) ?? []).filter((each) => each.commandId !== commandId),
          );
          store?.redraw(true);
          return result;
        });
      const send = lock.withPermits(1)(
        connection
          .call((client) => client["app.data.write"]({ commandId, appId, version, ops: made.ops }))
          .pipe(
            Effect.map((outcome): AppWriteResult =>
              outcome._tag === "applied"
                ? {
                    _tag: "applied",
                    records: outcome.records.map((record) => ({ ...record, pending: false })),
                    removed: outcome.removed,
                  }
                : { _tag: "refused", reason: outcome.reason, detail: outcome.detail },
            ),
            Effect.orElseSucceed((): AppWriteResult => ({ _tag: "failed" })),
          ),
      );
      // In the store's own scope: the write goes on when whoever made it goes.
      const fiber = yield* send.pipe(Effect.exit, Effect.flatMap(settle), Effect.forkIn(scope));
      return yield* Fiber.join(fiber);
    });

    const open = Effect.fn("BotApps.open")(function* (appId: BotAppId, version?: number) {
      return yield* connection
        .call((client) =>
          client["app.open"](version === undefined ? { appId } : { appId, version }),
        )
        .pipe(
          Effect.map((view): AppOpenResult => ({ _tag: "opened", view })),
          Effect.catchTag("NotFound", () => Effect.succeed<AppOpenResult>({ _tag: "gone" })),
          Effect.orElseSucceed((): AppOpenResult => ({ _tag: "failed" })),
        );
    });

    const versions = Effect.fn("BotApps.versions")(function* (appId: BotAppId) {
      return yield* connection
        .call((client) => client["app.versions"]({ appId }))
        .pipe(Effect.exit, Effect.map(intentResult));
    });

    const update = Effect.fn("BotApps.update")(function* (appId: BotAppId, changes: AppChanges) {
      const commandId = yield* actions.commandId;
      return yield* connection
        .call((client) => client["app.update"]({ commandId, appId, ...changes }))
        .pipe(Effect.exit, Effect.map(intentResult));
    });

    const remove = Effect.fn("BotApps.remove")(function* (appId: BotAppId) {
      const commandId = yield* actions.commandId;
      return yield* connection
        .call((client) => client["app.delete"]({ commandId, appId }))
        .pipe(Effect.exit, Effect.map(intentResult));
    });

    const restore = Effect.fn("BotApps.restore")(function* (appId: BotAppId, version: number) {
      const commandId = yield* actions.commandId;
      return yield* connection
        .call((client) => client["app.restore"]({ commandId, appId, version }))
        .pipe(Effect.exit, Effect.map(intentResult));
    });

    return BotApps.of({
      supported: roster.apps,
      library: libraryRead,
      open,
      versions,
      update,
      remove,
      restore,
      data: stores.acquire,
    });
  }),
);
