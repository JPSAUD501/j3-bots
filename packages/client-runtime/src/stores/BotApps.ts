// SPDX-License-Identifier: AGPL-3.0-or-later
import type {
  BotAppId,
  BotAppLibrary,
  BotAppSummary,
  BotAppVersion,
  BotAppView,
  CommandError,
  Pins,
} from "@j3-bots/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Latch from "effect/Latch";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { Connection, type J3RpcClient, type NotPaired } from "../connection/Connection.ts";
import { Actions, changeResult, type IntentResult, intentResult } from "../intents/Actions.ts";
import { Cell, type Readable } from "../Store.ts";
import { type AppData, type AppRecordsRpc, makeAppRecords } from "./appRecords.ts";

export type { AppData, AppDataState, AppWriteResult } from "./appRecords.ts";
import { type Change, makePending } from "./pending.ts";
import { Roster } from "./Roster.ts";
import { having, mapped } from "./changed.ts";
import { loading, mapReady, markStale, ready, type Synced } from "./synced.ts";

/** A version of an app to draw, or why there is none. */
export type AppOpenResult =
  | { readonly _tag: "opened"; readonly view: BotAppView }
  /** The app, or that version of it, is gone: deleted, or never there. */
  | { readonly _tag: "gone" }
  /** It could not be read now: the device is not paired, or the server failed. */
  | { readonly _tag: "failed" };

/** An app's records' requests on the J3 Bots socket. */
const recordsRpcOf = (client: J3RpcClient): AppRecordsRpc => ({
  subscribe: (request) => client["app.data.subscribe"](request),
  write: (request) => client["app.data.write"](request),
});

/** What `update` changes of an app. */
export type BotAppChange =
  /** Pins it at the end of the Pinned strip, or unpins it. */
  | { readonly pinned: boolean; readonly archived?: undefined }
  /** Archiving unpins it; an archived app takes no writes. */
  | { readonly archived: boolean };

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
    /** A version of an app to draw, the current one without `version`, as the changes made to the app leave it. */
    readonly open: (appId: BotAppId, version?: number) => Effect.Effect<AppOpenResult>;
    /** The versions the server keeps, newest first. */
    readonly versions: (
      appId: BotAppId,
    ) => Effect.Effect<IntentResult<ReadonlyArray<BotAppVersion>>>;
    /** Pins, archives or unarchives the app, shown at once. */
    readonly update: (appId: BotAppId, change: BotAppChange) => Effect.Effect<IntentResult>;
    /** Deletes the app, its versions and its records: it goes at once, and comes back if the server refuses. */
    readonly remove: (appId: BotAppId) => Effect.Effect<IntentResult>;
    /** Whether the server has yet to answer a change to an app. */
    readonly saving: Readable<boolean>;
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

const withApps = (
  library: BotAppLibrary,
  next: (app: BotAppSummary) => BotAppSummary,
): BotAppLibrary => {
  const apps = mapped(library.apps, next);
  return apps === library.apps ? library : { ...library, apps };
};

const archivedApp =
  (appId: BotAppId, archived: boolean) =>
  (library: BotAppLibrary): BotAppLibrary =>
    withApps(library, (app) => (app.id === appId ? having(app, { archived }) : app));

/** The library with each app pinned as the strip says: the two never show a pin at odds. */
const pinnedAs =
  (strip: Pins) =>
  (library: BotAppLibrary): BotAppLibrary => {
    const pinned = new Set(strip.flatMap((pin) => (pin._tag === "app" ? [pin.appId] : [])));
    return withApps(library, (app) => having(app, { pinned: !app.archived && pinned.has(app.id) }));
  };

const withoutApp =
  (appId: BotAppId) =>
  (library: BotAppLibrary): BotAppLibrary =>
    library.apps.some((app) => app.id === appId)
      ? { ...library, apps: library.apps.filter((app) => app.id !== appId) }
      : library;

export const layer = Layer.effect(
  BotApps,
  Effect.gen(function* () {
    const connection = yield* Connection;
    const actions = yield* Actions;
    const roster = yield* Roster;
    const random = yield* SecureRandom.SecureRandom;
    const scope = yield* Scope.Scope;
    const context = yield* Effect.context<never>();
    const library = yield* makePending<Synced<BotAppLibrary>, J3RpcClient, NotPaired>({
      initial: loading,
      connection,
      commandId: actions.commandId,
    });

    const shown = new Cell(library.drawn.get());
    const show = () => {
      const strip = roster.pins.get();
      const drawn = library.drawn.get();
      shown.set(strip === null ? drawn : mapReady(drawn, pinnedAs(strip)));
    };
    const unfollow = [library.drawn.subscribe(show), roster.pins.subscribe(show)];
    yield* Effect.addFinalizer(() => Effect.sync(() => unfollow.forEach((stop) => stop())));

    const followLibrary = connection.eachSession((client) =>
      library
        .follow(
          client,
          // An older server keeps no apps: nothing is asked of it. Each frame is the whole library.
          Stream.unwrap(
            Effect.map(roster.appsOn(client), (has) =>
              has ? client["apps.subscribe"]() : Stream.empty,
            ),
          ),
          ready,
        )
        .pipe(Effect.ensuring(Effect.sync(() => library.confirm(markStale)))),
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
        return shown.get();
      },
      subscribe: (listener) => {
        follow();
        return shown.subscribe(listener);
      },
    };
    /** Changes the library, which is followed from then on: no change is sent before the server told it. */
    const change = <R>(made: Change<Synced<BotAppLibrary>, J3RpcClient, R, CommandError>) =>
      Effect.suspend(() => {
        follow();
        return changeResult(library.run(made));
      });

    /**
     * The last change made to each app, while one is under way: `ended` opens
     * once it did. `archives` is what an archiving or its undoing sets, or
     * null for another change: the opposite made right after it sets the same,
     * and takes its place. Once a change of another kind waits for it, none
     * does, or that change would go before it.
     */
    const lastOf = new Map<
      BotAppId,
      { readonly ended: Latch.Latch; readonly archives: string | null }
    >();
    let archivings = 0;
    /**
     * Makes a change to an app, given what to wait for before it is sent: the
     * app's changes made before it. A pin goes with the roster's changes and
     * the others with the library's, so neither knows of the other's.
     */
    const inOrder = (
      appId: BotAppId,
      archives: string | null,
      make: (after: Effect.Effect<unknown>) => Effect.Effect<IntentResult>,
    ) =>
      Effect.suspend(() => {
        const before = lastOf.get(appId);
        const mine = { ended: Latch.makeUnsafe(false), archives };
        lastOf.set(appId, mine);
        return make(before?.ended.await ?? Effect.void).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              if (lastOf.get(appId) === mine) lastOf.delete(appId);
              mine.ended.openUnsafe();
            }),
          ),
          // It ends with the change, not with who waits for it; and it starts in this step, so it shows at once.
          Effect.forkIn(scope, { startImmediately: true }),
          Effect.flatMap(Fiber.join),
        );
      });

    const records = makeAppRecords({
      link: {
        eachSession: (use) => connection.eachSession((client) => use(recordsRpcOf(client))),
        call: (use) => connection.call((client) => use(recordsRpcOf(client))),
      },
      commandId: actions.commandId,
      random,
      scope,
    });

    const open = Effect.fn("BotApps.open")(function* (appId: BotAppId, version?: number) {
      // Read before an unarchiving on its way, it would come back as an app that takes no writes.
      yield* lastOf.get(appId)?.ended.await ?? Effect.void;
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

    const update = Effect.fn("BotApps.update")((appId: BotAppId, changes: BotAppChange) =>
      Effect.suspend(() => {
        if (changes.archived === undefined) {
          return inOrder(appId, null, (after) => roster.pinApp(appId, changes.pinned, after));
        }
        const sets = lastOf.get(appId)?.archives ?? `${appId} archived ${++archivings}`;
        return inOrder(appId, sets, (after) =>
          change({
            about: [appId],
            sets,
            after,
            apply: (current) => mapReady(current, archivedApp(appId, changes.archived)),
            send: (client, commandId) => client["app.update"]({ commandId, appId, ...changes }),
          }),
        );
      }),
    );

    const remove = Effect.fn("BotApps.remove")((appId: BotAppId) =>
      inOrder(appId, null, (after) =>
        change({
          about: [appId],
          after,
          apply: (current) => mapReady(current, withoutApp(appId)),
          send: (client, commandId) =>
            client["app.delete"]({ commandId, appId }).pipe(
              // Gone already, as when another device deleted it: that is what was asked.
              Effect.catchTag("NotFound", () => Effect.void),
            ),
        }),
      ),
    );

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
      saving: library.unsaved,
      restore,
      data: records.data,
    });
  }),
);
