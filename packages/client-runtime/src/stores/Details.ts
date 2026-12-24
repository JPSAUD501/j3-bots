// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type AvatarChoice,
  type Bot,
  type BotFile,
  type BotId,
  type BotTemplate,
  type EffortLevel,
  type MemoryDocument,
  type MemoryFile,
  type MemoryPath,
  type MemoryRevision,
  type MemoryScope,
  type ModelChoice,
  type PermissionMode,
  type Profile,
  type ProfileChanges,
  READ_TRIGGERS,
  type Room,
  type RoomId,
  type Routine,
  type RoutineId,
  type RoutineRun,
  type Sequence,
  type TemplateTooLarge,
} from "@j3-bots/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { Connection, type J3RpcClient, type NotPaired } from "../connection/Connection.ts";
import {
  Actions,
  changeResult,
  type IntentFailure,
  intentFailure,
  intentResult,
  type IntentResult,
} from "../intents/Actions.ts";
import { Cell, type Readable, waitFor } from "../Store.ts";
import { routinesWith } from "./changed.ts";
import { makeKeyed } from "./keyed.ts";
import { makePending } from "./pending.ts";
import { type Loaded, makeLive, staleLoaded } from "./reads.ts";
import { loading, mapReady, ready } from "./synced.ts";

/** How many of a bot's newest files its details list. */
const FILES_PAGE = 50;

/** How many of a routine's newest runs its history lists. */
const RUNS_PAGE = 50;

/** A routine's newest runs, newest first, and whether it kept older ones. */
export interface RoutineRuns {
  readonly runs: ReadonlyArray<RoutineRun>;
  readonly hasOlder: boolean;
}

type RoutineList = Loaded<ReadonlyArray<Routine>>;

const withEnabled =
  (routineId: RoutineId, enabled: boolean) =>
  (list: RoutineList): RoutineList =>
    list._tag === "not-found"
      ? list
      : mapReady(list, (routines) => routinesWith(routines, routineId, enabled));

const memoryKey = (scope: MemoryScope) => (scope._tag === "bot" ? `bot:${scope.botId}` : "shared");

/** What creating a bot takes. Fields left out take the server's defaults. */
export interface BotDraft {
  readonly name: Profile["name"];
  readonly title?: Profile["title"];
  readonly avatar?: AvatarChoice;
  readonly job?: Profile["job"];
  readonly model?: ModelChoice;
  /** A level of `model`; the harness's default when left out (`Bot.effort`). */
  readonly effort?: EffortLevel | null;
  /** Fast mode, for a `model` the engine reports one for (`Bot.fast`). */
  readonly fast?: boolean;
  readonly permissionMode?: PermissionMode;
  readonly primary?: boolean;
  /** Creates it among the hidden conversations; visible when left out. */
  readonly hidden?: boolean;
}

/** What asking the server for a bot's template got. */
export type BotTemplateResult =
  | { readonly _tag: "done"; readonly value: BotTemplate }
  /** Its file would be over the size any J3 Bots reads: nothing to share until a part is shortened. */
  | { readonly _tag: "too-large"; readonly error: TemplateTooLarge }
  | { readonly _tag: "failed"; readonly failure: IntentFailure };

/**
 * A bot to create from a template the operator has seen, with the model the
 * preview showed (`templateStart`) and the permission mode only when the
 * operator picked one: left out, the server decides it as the preview did
 * (`templatePermissionMode`), from the model's default at that moment.
 */
export interface TemplateDraft {
  readonly template: BotTemplate;
  readonly model?: ModelChoice;
  /** As `BotDraft`'s, for `model`. */
  readonly effort?: EffortLevel | null;
  /** As `BotDraft`'s, for `model`. */
  readonly fast?: boolean;
  readonly permissionMode?: PermissionMode;
  /** Creates it among the hidden conversations; visible when left out. */
  readonly hidden?: boolean;
}

/** What `updateBot` changes. Fields left out keep their value. */
export interface BotChanges {
  readonly profile?: ProfileChanges;
  readonly model?: ModelChoice;
  /** A level of the bot's model, or null for the default (`Bot.effort`). */
  readonly effort?: EffortLevel | null;
  /** Fast mode, for a model the engine reports one for (`Bot.fast`). */
  readonly fast?: boolean;
  readonly permissionMode?: PermissionMode;
  /** Whether it is among the hidden conversations: the operator's choice, which no bot changes. */
  readonly hidden?: boolean;
}

/** What creating a room takes. */
export interface RoomDraft {
  readonly name: string;
  /** Two to six bots, in the order the room lists them in. */
  readonly members: ReadonlyArray<BotId>;
  /** Creates it among the hidden conversations; visible when left out. */
  readonly hidden?: boolean;
}

/** What `writeMemory` writes: the file's new text, over the revision the operator read. */
export interface MemoryEdit {
  readonly text: string;
  /** Null creates the file. */
  readonly revision: MemoryRevision | null;
}

/**
 * A save under way, with what it sends, or one that failed, with what it sent
 * and why, so a form opened after it can offer the operator's edit again. A
 * save that succeeded leaves nothing: the saved value shows where it lives.
 */
export type Save<C> =
  | { readonly _tag: "saving"; readonly changes: C }
  | { readonly _tag: "failed"; readonly changes: C; readonly failure: IntentFailure };

/**
 * How a save ended, or `pairing-changed`: the window follows another pairing
 * than the one the save started under, or none, so nothing of it shows.
 */
export type SaveResult<A> = IntentResult<A> | { readonly _tag: "pairing-changed" };

/** A memory file's key in `memorySaves`. */
export const memorySaveKey = (scope: MemoryScope, path: MemoryPath) =>
  `${memoryKey(scope)}/${path}`;

/** `freshStart`'s key in `Actions`, so the button takes no second press while it runs. */
export const freshStartAction = (botId: BotId) => `fresh-start:${botId}`;

/**
 * A bot as its details show it, and what the operator does to a bot itself:
 * its files, its memory and its routines, live while they are open; creating
 * it, starting it fresh, deleting it. And what the operator does to a room:
 * creating, changing, archiving and deleting it. The roster shows the result.
 */
export class Details extends Context.Service<
  Details,
  {
    /** The bot's newest files, read again whenever a socket opens. */
    readonly files: (
      botId: BotId,
    ) => Effect.Effect<Readable<Loaded<ReadonlyArray<BotFile>>>, never, Scope.Scope>;
    /**
     * The memory files of a bot, or the shared ones, read again whenever a
     * socket opens and after each write from this window.
     */
    readonly memory: (
      scope: MemoryScope,
    ) => Effect.Effect<Readable<Loaded<ReadonlyArray<MemoryFile>>>, never, Scope.Scope>;
    readonly readMemory: (
      scope: MemoryScope,
      path: MemoryPath,
    ) => Effect.Effect<IntentResult<MemoryDocument>>;
    /** The bot's routines, live. */
    readonly routines: (
      botId: BotId,
    ) => Effect.Effect<Readable<Loaded<ReadonlyArray<Routine>>>, never, Scope.Scope>;
    /**
     * A routine's newest runs, read again whenever a socket opens and each
     * time the routine changes while its bot's routines are open, as when a
     * run starts or ends.
     */
    readonly routineRuns: (
      routineId: RoutineId,
    ) => Effect.Effect<Readable<Loaded<RoutineRuns>>, never, Scope.Scope>;
    /** Turns a routine on or off, shown at once and as it was again if the server refuses. */
    readonly setRoutineEnabled: (
      routineId: RoutineId,
      enabled: boolean,
    ) => Effect.Effect<IntentResult>;
    /** Whether the server has yet to answer a routine's switch. */
    readonly saving: Readable<boolean>;
    /**
     * Writes a memory file's text, failing with `Conflict("stale-revision")`
     * if it changed since `edit.revision` was read.
     */
    readonly writeMemory: (
      scope: MemoryScope,
      path: MemoryPath,
      edit: MemoryEdit,
    ) => Effect.Effect<SaveResult<MemoryDocument>>;
    /**
     * The latest write of each memory file, by `memorySaveKey`, while under
     * way or once failed. Like `botSaves`, it holds only the saves of the
     * pairing this window follows, and empties when that pairing changes.
     */
    readonly memorySaves: Readable<ReadonlyMap<string, Save<MemoryEdit>>>;
    /** Lets go of a failed write the operator gave up on. One under way stays. */
    readonly dismissMemorySave: (scope: MemoryScope, path: MemoryPath) => void;
    readonly createBot: (draft: BotDraft) => Effect.Effect<IntentResult<Bot>>;
    /** The bot as a template, read from the server when asked: it is never kept. */
    readonly botTemplate: (botId: BotId) => Effect.Effect<BotTemplateResult>;
    readonly createBotFromTemplate: (draft: TemplateDraft) => Effect.Effect<IntentResult<Bot>>;
    /** Changes a bot's profile, model or permission mode. The roster shows the result. */
    readonly updateBot: (botId: BotId, changes: BotChanges) => Effect.Effect<SaveResult<Bot>>;
    /**
     * The latest update of each bot, while under way or once failed. It
     * outlives the form that started it, which can close before the answer.
     */
    readonly botSaves: Readable<ReadonlyMap<BotId, Save<BotChanges>>>;
    /** Lets go of a failed update the operator gave up on. One under way stays. */
    readonly dismissBotSave: (botId: BotId) => void;
    readonly freshStart: (botId: BotId) => Effect.Effect<IntentResult>;
    readonly createRoom: (draft: RoomDraft) => Effect.Effect<IntentResult<Room>>;
    /**
     * `room.form`: a room of these bots, called `name` (their names) until
     * they name it, whose members introduce themselves once Undo has passed.
     */
    readonly formRoom: (
      name: string,
      members: ReadonlyArray<BotId>,
    ) => Effect.Effect<IntentResult<Room>>;
    /** `room.join`: the bot joins the room, and introduces itself once Undo has passed. */
    readonly joinRoom: (roomId: RoomId, botId: BotId) => Effect.Effect<IntentResult<Room>>;
    /** `room.undoJoin`: takes a join back while Undo lasts. */
    readonly undoJoin: (roomId: RoomId, botId: BotId) => Effect.Effect<IntentResult<Room>>;
  }
>()("@j3-bots/client-runtime/stores/Details") {}

export const layer = Layer.effect(
  Details,
  Effect.gen(function* () {
    const connection = yield* Connection;
    const actions = yield* Actions;
    const scope = yield* Scope.Scope;

    const files = makeLive<BotId, ReadonlyArray<BotFile>>({
      scope,
      connection,
      keyOf: (botId) => botId,
      follow: (botId, client, set) =>
        client["bot.files"]({ botId, before: null, limit: FILES_PAGE }).pipe(
          Effect.flatMap((page) => set(() => page.files)),
          Effect.andThen(Effect.never),
        ),
    });

    // How many writes this window made to each scope's memory, so its list is read again.
    const written = new Cell<ReadonlyMap<string, number>>(new Map());
    const writesTo = (key: string) => written.get().get(key) ?? 0;

    const memory = makeLive<MemoryScope, ReadonlyArray<MemoryFile>>({
      scope,
      connection,
      keyOf: memoryKey,
      follow: (memoryScope, client, set) => {
        const key = memoryKey(memoryScope);
        // Counted before the read, so a write the read may have missed reads it again.
        return Effect.suspend(() => {
          const seen = writesTo(key);
          return client["memory.list"]({ scope: memoryScope }).pipe(
            Effect.flatMap((list) => set(() => list)),
            Effect.andThen(waitFor(written, () => writesTo(key) !== seen)),
          );
        }).pipe(Effect.forever);
      },
    });

    // How many times each routine changed in this window's subscriptions, so its runs are read again.
    const routineChanges = new Cell<ReadonlyMap<RoutineId, number>>(new Map());
    const changesOf = (routineId: RoutineId) => routineChanges.get().get(routineId) ?? 0;
    const changed = (routineIds: ReadonlySet<RoutineId>) =>
      routineChanges.update((current) => {
        const next = new Map(current);
        for (const routineId of routineIds) next.set(routineId, (current.get(routineId) ?? 0) + 1);
        return next;
      });

    /**
     * A bot's routines on every socket, with the changes to them on their way.
     * Routines are few, so every socket starts again from a snapshot; read
     * again on it after a change, they resume from the last frame taken.
     */
    const openRoutines = Effect.fnUntraced(function* (botId: BotId) {
      const list = yield* makePending<RoutineList, J3RpcClient, NotPaired>({
        initial: loading,
        connection,
        commandId: actions.commandId,
      });
      let sequence: Sequence | null = null;
      const frames = (client: J3RpcClient) =>
        Stream.suspend(() =>
          // `withEvents` for a server of 0.13.0 to 0.18.0, which knows no `triggers`.
          client["routines.subscribe"]({
            botId,
            after: sequence,
            withEvents: true,
            triggers: READ_TRIGGERS,
          }),
        );
      const run = connection
        .eachSession((client) => {
          sequence = null;
          return list
            .follow(client, frames(client), (frame, current): RoutineList => {
              sequence = frame.sequence;
              const held = current._tag === "ready" ? current.value : [];
              // Every routine the frame changed, deleted ones too, so their
              // runs are read again and a deleted one's read finds it gone. A
              // snapshot also changes those the one before held: one missing
              // from it was deleted.
              if (frame._tag === "snapshot") {
                changed(new Set([...held, ...frame.routines].map((routine) => routine.id)));
                return ready(frame.routines);
              }
              changed(new Set([...frame.remove, ...frame.upsert.map((routine) => routine.id)]));
              const byId = new Map(held.map((routine) => [routine.id, routine]));
              for (const routineId of frame.remove) byId.delete(routineId);
              for (const routine of frame.upsert) byId.set(routine.id, routine);
              return ready([...byId.values()]);
            })
            .pipe(Effect.ensuring(Effect.sync(() => list.confirm(staleLoaded))));
        })
        .pipe(
          Effect.catchTag("NotFound", () =>
            Effect.sync(() => list.confirm(() => ({ _tag: "not-found" }))),
          ),
        );
      return { value: list, run, close: () => {} };
    });
    const routines = makeKeyed(scope, (botId: BotId) => botId, openRoutines);

    const routineRuns = makeLive<RoutineId, RoutineRuns>({
      scope,
      connection,
      keyOf: (routineId) => routineId,
      // Counted before the read, so a change the read may have missed reads it again.
      follow: (routineId, client, set) =>
        Effect.suspend(() => {
          const seen = changesOf(routineId);
          return client["routine.runs"]({ routineId, before: null, limit: RUNS_PAGE }).pipe(
            Effect.flatMap((page) => set(() => page)),
            Effect.andThen(waitFor(routineChanges, () => changesOf(routineId) !== seen)),
          );
        }).pipe(Effect.forever),
    });

    const readMemory = (memoryScope: MemoryScope, path: MemoryPath) =>
      connection
        .call((client) => client["memory.read"]({ scope: memoryScope, path }))
        .pipe(Effect.exit, Effect.map(intentResult));

    const memorySaves = new Cell<ReadonlyMap<string, Save<MemoryEdit>>>(new Map());
    const botSaves = new Cell<ReadonlyMap<BotId, Save<BotChanges>>>(new Map());
    // A save belongs to the pairing it started under, and a window shows only
    // those of the pairing it follows: they go in the step the pairing changes.
    yield* Effect.acquireRelease(
      Effect.sync(() =>
        connection.pairing.subscribe(() => {
          memorySaves.set(new Map());
          botSaves.set(new Map());
        }),
      ),
      (stop) => Effect.sync(stop),
    );

    const dismissFailed = <K, C>(saves: Cell<ReadonlyMap<K, Save<C>>>, key: K) => {
      if (saves.get().get(key)?._tag !== "failed") return;
      saves.update((current) => {
        const next = new Map(current);
        next.delete(key);
        return next;
      });
    };

    /**
     * Runs `command` as the latest save of `key` in `saves`, and records how it
     * ended, unless the pairing changed meanwhile.
     */
    const tracked = Effect.fn("Details.tracked")(function* <K, C, A>(
      saves: Cell<ReadonlyMap<K, Save<C>>>,
      key: K,
      changes: C,
      command: Effect.Effect<IntentResult<A>>,
    ) {
      const pairing = connection.pairing.get();
      const saving: Save<C> = { _tag: "saving", changes };
      saves.update((current) => new Map(current).set(key, saving));
      const result = yield* command;
      // A pairing never returns once it ended, and its saves went with it.
      if (connection.pairing.get() !== pairing) {
        const changed: SaveResult<A> = { _tag: "pairing-changed" };
        return changed;
      }
      // A later save of the same thing speaks for itself.
      if (saves.get().get(key) === saving) {
        saves.update((current) => {
          const next = new Map(current);
          if (result._tag === "done") next.delete(key);
          else next.set(key, { _tag: "failed", changes, failure: result.failure });
          return next;
        });
      }
      return result;
    });

    const writeMemory = Effect.fn("Details.writeMemory")(function* (
      memoryScope: MemoryScope,
      path: MemoryPath,
      edit: MemoryEdit,
    ) {
      const commandId = yield* actions.commandId;
      const result = yield* tracked(
        memorySaves,
        memorySaveKey(memoryScope, path),
        edit,
        connection
          .call((client) =>
            client["memory.write"]({
              commandId,
              scope: memoryScope,
              path,
              text: edit.text,
              revision: edit.revision,
            }),
          )
          .pipe(Effect.exit, Effect.map(intentResult)),
      );
      if (result._tag === "done") {
        const key = memoryKey(memoryScope);
        written.update((current) => new Map(current).set(key, writesTo(key) + 1));
      }
      return result;
    });

    const updateBot = Effect.fn("Details.updateBot")(function* (botId: BotId, changes: BotChanges) {
      const commandId = yield* actions.commandId;
      return yield* tracked(
        botSaves,
        botId,
        changes,
        connection
          .call((client) => client["bot.update"]({ commandId, botId, ...changes }))
          .pipe(Effect.exit, Effect.map(intentResult)),
      );
    });

    const setRoutineEnabled = Effect.fn("Details.setRoutineEnabled")(
      (routineId: RoutineId, enabled: boolean) =>
        Effect.suspend(() => {
          const botId = routines.find(({ drawn }) => {
            const list = drawn.get();
            return list._tag === "ready" && list.value.some((routine) => routine.id === routineId);
          });
          // One no open list shows, as once it was deleted: the server says how it goes.
          if (botId === null) {
            return Effect.flatMap(actions.commandId, (commandId) =>
              changeResult(
                connection.call((client) =>
                  client["routine.update"]({ commandId, routineId, enabled }),
                ),
              ),
            );
          }
          return changeResult(
            routines.change(botId, (list) =>
              list.run({
                about: [routineId],
                sets: routineId,
                apply: withEnabled(routineId, enabled),
                send: (client, commandId) =>
                  client["routine.update"]({ commandId, routineId, enabled }),
              }),
            ),
          );
        }),
    );

    const createBot = Effect.fn("Details.createBot")(function* (draft: BotDraft) {
      const commandId = yield* actions.commandId;
      return yield* connection
        .call((client) => client["bot.create"]({ commandId, ...draft }))
        .pipe(Effect.exit, Effect.map(intentResult));
    });

    const botTemplate = Effect.fn("Details.botTemplate")(function* (botId: BotId) {
      return yield* connection
        .call((client) => client["bot.template"]({ botId }))
        .pipe(
          Effect.map((value): BotTemplateResult => ({ _tag: "done", value })),
          Effect.catchTag("TemplateTooLarge", (error) =>
            Effect.succeed<BotTemplateResult>({ _tag: "too-large", error }),
          ),
          Effect.catchCause((cause) =>
            Effect.succeed<BotTemplateResult>({ _tag: "failed", failure: intentFailure(cause) }),
          ),
        );
    });

    const createBotFromTemplate = Effect.fn("Details.createBotFromTemplate")(function* (
      draft: TemplateDraft,
    ) {
      const commandId = yield* actions.commandId;
      return yield* connection
        .call((client) => client["bot.createFromTemplate"]({ commandId, ...draft }))
        .pipe(Effect.exit, Effect.map(intentResult));
    });

    const freshStart = Effect.fn("Details.freshStart")(function* (botId: BotId) {
      const commandId = yield* actions.commandId;
      return yield* actions.run(
        freshStartAction(botId),
        null,
        connection.call((client) => client["bot.freshStart"]({ commandId, botId })),
      );
    });

    const createRoom = Effect.fn("Details.createRoom")(function* (draft: RoomDraft) {
      const commandId = yield* actions.commandId;
      return yield* connection
        .call((client) => client["room.create"]({ commandId, ...draft }))
        .pipe(Effect.exit, Effect.map(intentResult));
    });

    const formRoom = Effect.fn("Details.formRoom")(function* (
      name: string,
      members: ReadonlyArray<BotId>,
    ) {
      const commandId = yield* actions.commandId;
      return yield* connection
        .call((client) => client["room.form"]({ commandId, name, members }))
        .pipe(Effect.exit, Effect.map(intentResult));
    });

    const joinRoom = Effect.fn("Details.joinRoom")(function* (roomId: RoomId, botId: BotId) {
      const commandId = yield* actions.commandId;
      return yield* connection
        .call((client) => client["room.join"]({ commandId, roomId, botId }))
        .pipe(Effect.exit, Effect.map(intentResult));
    });

    const undoJoin = Effect.fn("Details.undoJoin")(function* (roomId: RoomId, botId: BotId) {
      const commandId = yield* actions.commandId;
      return yield* connection
        .call((client) => client["room.undoJoin"]({ commandId, roomId, botId }))
        .pipe(Effect.exit, Effect.map(intentResult));
    });

    return Details.of({
      files: files.acquire,
      memory: memory.acquire,
      readMemory,
      writeMemory,
      memorySaves,
      dismissMemorySave: (memoryScope, path) =>
        dismissFailed(memorySaves, memorySaveKey(memoryScope, path)),
      routines: Effect.fn("Details.routines")((botId: BotId) =>
        Effect.map(routines.acquire(botId), (list) => list.drawn),
      ),
      routineRuns: routineRuns.acquire,
      setRoutineEnabled,
      saving: routines.saving,
      createBot,
      botTemplate,
      createBotFromTemplate,
      updateBot,
      botSaves,
      dismissBotSave: (botId) => dismissFailed(botSaves, botId),
      freshStart,
      createRoom,
      formRoom,
      joinRoom,
      undoJoin,
    });
  }),
);
