// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type AppDataFrame,
  AppRecordId,
  type AppWriteOp,
  type AppWriteOutcome,
  type AppWriteRefusal,
  type BotAppId,
  type CommandError,
  type CommandId,
  type NotFound,
  type Sequence,
} from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import type { RpcClientError } from "effect/rpc/RpcClientError";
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

/** The two requests an app's records take, on whichever socket carries them. */
export interface AppRecordsRpc {
  readonly subscribe: (request: {
    readonly appId: BotAppId;
    readonly after: Sequence | null;
  }) => Stream.Stream<AppDataFrame, NotFound | RpcClientError>;
  readonly write: (request: {
    readonly commandId: CommandId;
    readonly appId: BotAppId;
    readonly version: number;
    readonly ops: ReadonlyArray<AppWriteOp>;
  }) => Effect.Effect<AppWriteOutcome, CommandError | RpcClientError>;
}

/**
 * The sockets an app's records travel over: the J3 Bots socket, or a Mini
 * App's. As `Sessions` gives them: `eachSession` runs on every socket as it
 * opens, and `call` until a socket answers, failing with `Lost` only when
 * none will.
 */
export interface AppRecordsLink<Lost> {
  readonly eachSession: (
    use: (rpc: AppRecordsRpc) => Effect.Effect<void, NotFound | RpcClientError>,
  ) => Effect.Effect<never, NotFound>;
  readonly call: <A, E>(
    use: (rpc: AppRecordsRpc) => Effect.Effect<A, E | RpcClientError>,
  ) => Effect.Effect<A, Exclude<E, RpcClientError> | Lost>;
}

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

/**
 * The records of the apps a client holds, over `link`: each app's opened on
 * first use and shared while held, and the writes made to them, which
 * outlive their holders, in `scope`.
 */
export const makeAppRecords = <Lost>(options: {
  readonly link: AppRecordsLink<Lost>;
  readonly commandId: Effect.Effect<CommandId>;
  readonly random: SecureRandom.SecureRandom["Service"];
  readonly scope: Scope.Scope;
}): { readonly data: (appId: BotAppId) => Effect.Effect<AppData, never, Scope.Scope> } => {
  const { link, random, scope } = options;
  // Kept apart from the records held, so a write outlives the screen that made it.
  const pending = new Map<BotAppId, ReadonlyArray<PendingWrite>>();
  const sending = new Map<BotAppId, Semaphore.Semaphore>();
  const held = new Map<BotAppId, Held>();

  const setPending = (appId: BotAppId, next: ReadonlyArray<PendingWrite>) => {
    if (next.length === 0) pending.delete(appId);
    else pending.set(appId, next);
  };

  const withIds = (ops: ReadonlyArray<AppWriteOp>) =>
    Effect.forEach(ops, (op) =>
      op.op === "create" && op.id === undefined
        ? Effect.map(random.randomBytes(12), (bytes): AppWriteOp => ({
            ...op,
            id: recordIdOf(bytes),
          }))
        : Effect.succeed(op),
    );

  const write = Effect.fn("AppRecords.write")(function* (
    appId: BotAppId,
    version: number,
    ops: ReadonlyArray<AppWriteOp>,
  ) {
    const commandId = yield* options.commandId;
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
      link
        .call((rpc) => rpc.write({ commandId, appId, version, ops: made.ops }))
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

      const follow = link.eachSession((rpc) =>
        rpc.subscribe({ appId, after: entry.model.sequence }).pipe(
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
      const run = follow.pipe(Effect.catchTag("NotFound", () => Effect.sync(() => phase("gone"))));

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

  return { data: makeKeyed(scope, (appId: BotAppId) => appId, openStore).acquire };
};
