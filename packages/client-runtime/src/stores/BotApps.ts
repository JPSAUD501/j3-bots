// SPDX-License-Identifier: AGPL-3.0-or-later
import type {
  BotAppId,
  BotAppLibrary,
  BotAppSummary,
  BotAppVersion,
  BotAppView,
} from "@j3-bots/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { Connection, type J3RpcClient } from "../connection/Connection.ts";
import { Actions, type IntentResult, intentResult } from "../intents/Actions.ts";
import { Cell, type Readable } from "../Store.ts";
import { type AppData, type AppRecordsRpc, makeAppRecords } from "./appRecords.ts";

export type { AppData, AppDataState, AppWriteResult } from "./appRecords.ts";
import { Roster } from "./Roster.ts";
import { loading, markStale, ready, type Synced } from "./synced.ts";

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
      data: records.data,
    });
  }),
);
