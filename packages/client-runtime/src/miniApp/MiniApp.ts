// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type BotAppId,
  type BrowserTabRef,
  type CommandError,
  type CommandId,
  type ConnectorAppAnswer,
  type ConnectorAppContext,
  type ConnectorAppContextOutcome,
  type ConnectorAppView,
  type ConnectorAppViewId,
  type EntryId,
  HTTP_PATHS,
  type MiniAppOpen,
  type MiniAppPanel,
  MiniAppRpcs,
  type MiniAppShown,
  type RoutineId,
  type SecretDraft,
  type SecretRequestAnswer,
  type SecretRequestFieldId,
  type SecretValue,
} from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Random from "effect/Random";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as SecureRandom from "effect/crypto/SecureRandom";
import type * as HttpClient from "effect/http/HttpClient";
import type * as RpcClient from "effect/rpc/RpcClient";
import type { RpcClientError } from "effect/rpc/RpcClientError";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import * as Socket from "effect/socket/Socket";
import type { BotAppDataHandle, BrowserViewHandle } from "../client.ts";
import { backoffDelay, ReconnectPolicy } from "../connection/Connection.ts";
import { commandIdFrom } from "../intents/Actions.ts";
import * as ServerHttp from "../connection/http.ts";
import { connectRpcSocket, makeSessions } from "../connection/sessions.ts";
import { alwaysForeground, Lifecycle, Network } from "../ports.ts";
import { Cell, type Readable } from "../Store.ts";
import { type AppRecordsRpc, makeAppRecords } from "../stores/appRecords.ts";
import type { AppOpenResult } from "../stores/BotApps.ts";
import { browserViewOf, BrowserViewEnded, type BrowserViewSize } from "../stores/browserView.ts";
import type { SecretsResult } from "../stores/Secrets.ts";
import { newSecretId } from "../stores/secretId.ts";
import { having, routinesWith } from "../stores/changed.ts";
import { makePending } from "../stores/pending.ts";
import { isStale, loading, mapReady, markStale, ready, type Synced } from "../stores/synced.ts";

// A Mini App's client (decision 0136): a page of J3 Bots that Telegram
// opened in a bot's Telegram conversation, acting for that bot alone. It
// holds no credential: what Telegram gave the page proves it, for as long as
// the server takes it, and each socket is opened with a ticket for it. Once
// the server refuses it, no socket will open again: the page is opened anew
// from Telegram.

/** The client of the Mini App socket's requests. */
export type MiniAppRpcClient = RpcClient.RpcClient<
  RpcGroup.Rpcs<typeof MiniAppRpcs>,
  RpcClientError
>;

/**
 * Where the Mini App's link to the server stands. `ended` once the server
 * refused what Telegram gave the page: it is over an hour old, or the
 * account was unlinked, or the bot taken off Telegram. Nothing is tried
 * again then.
 */
export type MiniAppState =
  | { readonly _tag: "connecting"; readonly attempt: number }
  | { readonly _tag: "connected" }
  | {
      readonly _tag: "waiting";
      readonly reason: "unreachable" | "dropped";
      readonly attempt: number;
      readonly retryAt: DateTime.Utc;
    }
  | { readonly _tag: "ended" };

/** The server refused the Mini App's proof, so no socket will answer. */
export class MiniAppEnded extends Schema.TaggedError<MiniAppEnded>()("MiniAppEnded", {}) {
  override get message(): string {
    return "The server no longer takes this Mini App's proof.";
  }
}

/** What a platform provides to run a Mini App's client. */
export type MiniAppPlatform =
  | HttpClient.HttpClient
  | Socket.WebSocketConstructor
  | SecureRandom.SecureRandom
  | Network;

/** What a Telegram message opens in the Mini App: what it shows, or that it is gone. */
export type MiniAppShownResult =
  | { readonly _tag: "shown"; readonly shown: MiniAppShown }
  | { readonly _tag: "gone" }
  | { readonly _tag: "failed" };

/** A value the person typed into a bot's ask for several, by the card's field. */
export interface MiniAppAskedValue {
  readonly field: SecretRequestFieldId;
  readonly value: typeof SecretValue.Type;
}

/**
 * A connector's app the bot's Telegram conversation shows, through the Mini
 * App socket. Each answers null when the app is gone or no socket answered.
 */
export interface MiniAppConnectorApps {
  readonly open: (viewId: ConnectorAppViewId) => Promise<ConnectorAppView | null>;
  readonly callTool: (
    viewId: ConnectorAppViewId,
    name: string,
    args: Schema.JsonObject,
    allowed: boolean,
  ) => Promise<ConnectorAppAnswer | null>;
  readonly readResource: (
    viewId: ConnectorAppViewId,
    uri: string,
  ) => Promise<ConnectorAppAnswer | null>;
  readonly setContext: (
    viewId: ConnectorAppViewId,
    context: ConnectorAppContext,
  ) => Promise<ConnectorAppContextOutcome | null>;
}

/** A Mini App's client, with each request answered as a promise. */
export interface MiniAppClient {
  readonly state: Readable<MiniAppState>;
  /**
   * The bot's panel, from the first socket on, marked stale while none is
   * open. A switch the person turns, and a Stop under way, show on it at
   * once, and as it was again if the server refuses.
   */
  readonly panel: Readable<Synced<MiniAppPanel>>;
  /** Each resolves true once the server took it. */
  readonly stop: () => Promise<boolean>;
  readonly setRoutine: (routineId: RoutineId, enabled: boolean) => Promise<boolean>;
  readonly setBrowser: (on: boolean) => Promise<boolean>;
  /** An app the bot made, at its newest version. */
  readonly openApp: (appId: BotAppId) => Promise<AppOpenResult>;
  /** The app's records, live until `release`, and the person's writes to them. */
  readonly appData: (appId: BotAppId) => BotAppDataHandle;
  /** Answers a card the bot waits on in its own conversation, as the panel lists them. */
  readonly provideSecret: (entryId: EntryId, answer: SecretRequestAnswer) => Promise<boolean>;
  /** Saves what a bot's ask asked for, for that bot alone. */
  readonly saveSecret: (entryId: EntryId, draft: SecretDraft) => Promise<SecretsResult>;
  /** Saves the values a bot's ask for several asked for, each for that bot alone. */
  readonly saveSecretValues: (
    entryId: EntryId,
    values: ReadonlyArray<MiniAppAskedValue>,
  ) => Promise<SecretsResult>;
  readonly declineSecretAsk: (entryId: EntryId) => Promise<boolean>;
  readonly answerBrowserHelp: (entryId: EntryId, outcome: "done" | "declined") => Promise<boolean>;
  /**
   * Shows the tab of a step the bot waits on in its browser, until `close`,
   * the card closes (status `gone`), or the session ends.
   */
  readonly openBrowserView: (input: {
    readonly entryId: EntryId;
    readonly ref: BrowserTabRef;
    readonly size: () => BrowserViewSize;
  }) => BrowserViewHandle;
  /** What a message of the bot's Telegram conversation opens here. */
  readonly shown: (entryId: EntryId) => Promise<MiniAppShownResult>;
  readonly connectorApps: MiniAppConnectorApps;
  /** Tries again at once, as when the network comes back. */
  readonly reconnectNow: () => void;
}

/** An app's records' requests on the Mini App socket. */
const recordsRpcOf = (client: MiniAppRpcClient): AppRecordsRpc => ({
  subscribe: (request) => client["miniApp.app.data.subscribe"](request),
  write: (request) => client["miniApp.app.data.write"](request),
});

type AttemptOutcome =
  | { readonly _tag: "unreachable" }
  | { readonly _tag: "dropped" }
  | { readonly _tag: "refused" };

/**
 * A Mini App's client for the server at `origin`, proving itself with
 * `open`, for as long as the scope is open: it connects at once, and follows
 * the bot's panel.
 */
export const makeMiniApp = Effect.fnUntraced(function* (origin: URL, open: MiniAppOpen) {
  const policy = yield* ReconnectPolicy;
  const http = yield* ServerHttp.make(origin, policy.requestTimeout);
  const makeWebSocket = yield* Socket.WebSocketConstructor;
  const random = yield* SecureRandom.SecureRandom;
  const lifecycle = yield* Lifecycle;
  const network = yield* Network;
  const scope = yield* Scope.Scope;

  const state = new Cell<MiniAppState>({ _tag: "connecting", attempt: 1 });
  // Every socket is the one session's: its key never changes.
  const sessions = yield* makeSessions<MiniAppRpcClient, "session", MiniAppEnded>({
    current: () => "session",
    ended: () => new MiniAppEnded(),
  });
  const commandId = commandIdFrom(random);
  const panel = yield* makePending<Synced<MiniAppPanel>, MiniAppRpcClient, MiniAppEnded>({
    initial: loading,
    connection: { pairing: new Cell("session"), call: sessions.call },
    commandId,
  });
  // Asks the supervisor to try now. One pending wake is enough.
  const wakes = yield* Queue.sliding<void>(1);

  const attempt: Effect.Effect<AttemptOutcome> = Effect.gen(function* () {
    const grant = yield* http.miniAppTicket(open);
    const url = http.socketUrl(grant.ticket, HTTP_PATHS.telegramMiniAppSocket);
    return yield* Effect.gen(function* () {
      const connected = yield* connectRpcSocket(MiniAppRpcs, url, policy, makeWebSocket);
      if (Option.isNone(connected)) return { _tag: "unreachable" } as const;
      const { client, closed } = connected.value;
      yield* sessions.open(client, "session", closed);
      state.set({ _tag: "connected" });
      yield* Deferred.await(closed);
      return { _tag: "dropped" } as const;
    }).pipe(Effect.ensuring(sessions.close), Effect.scoped);
  }).pipe(
    Effect.catchTags({
      ServerUnreachable: () => Effect.succeed({ _tag: "unreachable" } as const),
      NotAuthenticated: () => Effect.succeed({ _tag: "refused" } as const),
    }),
  );

  const supervise = Effect.gen(function* () {
    let failures = 0;
    while (true) {
      state.set({ _tag: "connecting", attempt: failures + 1 });
      const outcome = yield* attempt;
      if (outcome._tag === "refused") {
        yield* sessions.end;
        state.set({ _tag: "ended" });
        return;
      }
      // A socket that was open starts the count again.
      failures = outcome._tag === "dropped" ? 1 : failures + 1;
      const delay = backoffDelay(failures, policy, yield* Random.next);
      const retryAt = DateTime.addDuration(yield* DateTime.now, delay);
      state.set({ _tag: "waiting", reason: outcome._tag, attempt: failures, retryAt });
      const woken = yield* Queue.take(wakes).pipe(
        Effect.as(true),
        Effect.timeoutOrElse({ duration: delay, orElse: () => Effect.succeed(false) }),
      );
      if (woken) failures = 0;
    }
  });
  yield* Effect.forkScoped(supervise);

  // The panel is followed from the start: it is what the page shows first.
  yield* sessions
    .eachSession((client) =>
      panel
        // Each frame is the whole panel.
        .follow(client, client["miniApp.subscribe"](), ready)
        .pipe(Effect.ensuring(Effect.sync(() => panel.confirm(markStale)))),
    )
    .pipe(
      // Its bot is gone: the server ends the session, and the page says so.
      Effect.catchTag("NotFound", () => Effect.void),
      Effect.forkScoped,
    );

  const records = makeAppRecords({
    link: {
      eachSession: (use) => sessions.eachSession((client) => use(recordsRpcOf(client))),
      call: (use) => sessions.call((client) => use(recordsRpcOf(client))),
    },
    commandId,
    random,
    scope,
  });

  /** Runs a command until a socket answers it: true once the server took it. */
  const command = <A, E>(send: (client: MiniAppRpcClient, id: CommandId) => Effect.Effect<A, E>) =>
    commandId.pipe(
      Effect.flatMap((id) => sessions.call((client) => send(client, id))),
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    );

  /** Changes what `sets` names of the bot, drawn on the panel before the answer: true once the server took it. */
  const change = <A>(made: {
    readonly sets: string;
    readonly apply: (panel: MiniAppPanel) => MiniAppPanel;
    /** It lets the bot use something: not drawn before its answer once the socket closed (`isStale`). */
    readonly grants?: true;
    readonly send: (
      client: MiniAppRpcClient,
      id: CommandId,
    ) => Effect.Effect<A, CommandError | RpcClientError>;
  }) =>
    panel
      .run({
        about: [made.sets],
        sets: made.sets,
        apply: (synced) =>
          made.grants === true && isStale(synced) ? synced : mapReady(synced, made.apply),
        send: made.send,
        answered: () => (synced) => mapReady(synced, made.apply),
      })
      .pipe(
        Effect.as(true),
        // The later change says how it went.
        Effect.catchTag("Superseded", () => Effect.succeed(true)),
        Effect.orElseSucceed(() => false),
      );

  /** Runs a request until a socket answers it: the server's refusal as a secrets' failure. */
  const save = <E extends CommandError>(
    send: (client: MiniAppRpcClient) => Effect.Effect<void, E | RpcClientError>,
  ): Effect.Effect<SecretsResult> =>
    sessions.call(send).pipe(
      Effect.as<SecretsResult>({ _tag: "done", value: undefined }),
      Effect.catch((error) =>
        Effect.succeed<SecretsResult>({
          _tag: "failed",
          failure:
            error._tag === "MiniAppEnded" ? { _tag: "unexpected" } : { _tag: "refused", error },
        }),
      ),
    );

  /** A request's answer, or null when what it names is gone or no socket answered. */
  const orNull = <A, E>(send: (client: MiniAppRpcClient) => Effect.Effect<A, E | RpcClientError>) =>
    sessions.call(send).pipe(Effect.orElseSucceed(() => null));

  const openView = browserViewOf({ lifecycle, network, makeWebSocket, policy });

  return {
    state,
    panel: panel.drawn,
    stop: change({
      sets: "stop",
      apply: (shown) =>
        shown.bot.stoppable ? having(shown, { bot: having(shown.bot, { stopping: true }) }) : shown,
      send: (client, id) => client["miniApp.stop"]({ commandId: id }),
    }),
    setRoutine: (routineId: RoutineId, enabled: boolean) =>
      change({
        sets: routineId,
        apply: (shown) =>
          having(shown, { routines: routinesWith(shown.routines, routineId, enabled) }),
        send: (client, id) => client["miniApp.setRoutine"]({ commandId: id, routineId, enabled }),
      }),
    setBrowser: (on: boolean) =>
      change({
        sets: "browser",
        grants: true,
        apply: (shown) => having(shown, { bot: having(shown.bot, { browser: on }) }),
        send: (client, id) => client["miniApp.setBrowser"]({ commandId: id, on }),
      }),
    openApp: (appId: BotAppId) =>
      sessions
        .call((client) => client["miniApp.app.open"]({ appId }))
        .pipe(
          Effect.map((view): AppOpenResult => ({ _tag: "opened", view })),
          Effect.catchTag("NotFound", () => Effect.succeed<AppOpenResult>({ _tag: "gone" })),
          Effect.orElseSucceed((): AppOpenResult => ({ _tag: "failed" })),
        ),
    data: records.data,
    provideSecret: (entryId: EntryId, answer: SecretRequestAnswer) =>
      sessions
        .call((client) => client["miniApp.secret.provide"]({ entryId, answer }))
        .pipe(
          Effect.as(true),
          Effect.orElseSucceed(() => false),
        ),
    saveSecret: (entryId: EntryId, draft: SecretDraft) =>
      Effect.flatMap(newSecretId(random), (id) =>
        save((client) => client["miniApp.secretAsk.save"]({ entryId, id, draft })),
      ),
    saveSecretValues: (entryId: EntryId, asked: ReadonlyArray<MiniAppAskedValue>) =>
      Effect.forEach(asked, ({ field, value }) =>
        Effect.map(newSecretId(random), (id) => ({ field, id, value })),
      ).pipe(
        Effect.flatMap((values) =>
          save((client) => client["miniApp.secretAsk.saveValues"]({ entryId, values })),
        ),
      ),
    declineSecretAsk: (entryId: EntryId) =>
      command((client, id) => client["miniApp.secretAsk.decline"]({ commandId: id, entryId })),
    answerBrowserHelp: (entryId: EntryId, outcome: "done" | "declined") =>
      command((client, id) =>
        client["miniApp.browserHelp.answer"]({ commandId: id, entryId, outcome }),
      ),
    browserView: (input: {
      readonly entryId: EntryId;
      readonly ref: BrowserTabRef;
      readonly size: () => BrowserViewSize;
    }) =>
      openView({
        ref: input.ref,
        size: input.size,
        // Each socket has a ticket of its own, which the card's tab alone takes.
        address: (query) =>
          sessions
            .call((client) => client["miniApp.browserHelp.view"]({ entryId: input.entryId }))
            .pipe(
              Effect.map((grant) =>
                http.socketUrl(grant.ticket, HTTP_PATHS.telegramMiniAppBrowser, query),
              ),
              Effect.catchTags({
                NotFound: () => Effect.fail(new BrowserViewEnded({ status: "gone" })),
                MiniAppEnded: () => Effect.fail(new BrowserViewEnded({ status: "failed" })),
              }),
            ),
      }),
    shown: (entryId: EntryId) =>
      sessions
        .call((client) => client["miniApp.shown"]({ entryId }))
        .pipe(
          Effect.map((shown): MiniAppShownResult => ({ _tag: "shown", shown })),
          Effect.catchTag("NotFound", () => Effect.succeed<MiniAppShownResult>({ _tag: "gone" })),
          Effect.orElseSucceed((): MiniAppShownResult => ({ _tag: "failed" })),
        ),
    connectorApps: {
      open: (viewId: ConnectorAppViewId) =>
        orNull((client) => client["miniApp.connectorApp.open"]({ viewId })),
      callTool: (
        viewId: ConnectorAppViewId,
        name: string,
        args: Schema.JsonObject,
        allowed: boolean,
      ) =>
        orNull((client) =>
          client["miniApp.connectorApp.callTool"]({ viewId, name, arguments: args, allowed }),
        ),
      readResource: (viewId: ConnectorAppViewId, uri: string) =>
        orNull((client) => client["miniApp.connectorApp.readResource"]({ viewId, uri })),
      setContext: (viewId: ConnectorAppViewId, context: ConnectorAppContext) =>
        orNull((client) => client["miniApp.connectorApp.setContext"]({ viewId, context })),
    },
    reconnectNow: Queue.offer(wakes, void 0).pipe(Effect.asVoid),
  };
});

/** `makeMiniApp`, with each request answered as a promise. */
export const createMiniAppClient = async <E>(options: {
  readonly origin: URL;
  readonly open: MiniAppOpen;
  readonly platform: Layer.Layer<MiniAppPlatform, E>;
}): Promise<MiniAppClient> => {
  // A page in Telegram keeps its sockets for as long as it is open, seen or not.
  const runtime = ManagedRuntime.make(
    Layer.mergeAll(
      Layer.provideMerge(ServerHttp.refuseRedirects, options.platform),
      alwaysForeground,
    ),
  );
  const context = await runtime.context();
  const run = {
    fork: Effect.runForkWith(context),
    promise: Effect.runPromiseWith(context),
    sync: Effect.runSyncWith(context),
  };
  const scope = run.sync(Scope.make());
  const services = run.sync(Scope.provide(makeMiniApp(options.origin, options.open), scope));

  /** Runs `use` in a scope of its own, which `release` closes once. */
  const hold = <A>(use: Effect.Effect<A, never, Scope.Scope>) => {
    const held = run.sync(Scope.make());
    const value = run.sync(Scope.provide(use, held));
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      run.fork(Scope.close(held, Exit.void));
    };
    return { value, release };
  };

  return {
    state: services.state,
    panel: services.panel,
    stop: () => run.promise(services.stop),
    setRoutine: (routineId, enabled) => run.promise(services.setRoutine(routineId, enabled)),
    setBrowser: (on) => run.promise(services.setBrowser(on)),
    openApp: (appId) => run.promise(services.openApp(appId)),
    appData: (appId) => {
      const { value, release } = hold(services.data(appId));
      return {
        state: value.state,
        onChange: value.onChange,
        write: (version, ops) => run.promise(value.write(version, ops)),
        release,
      };
    },
    provideSecret: (entryId, answer) => run.promise(services.provideSecret(entryId, answer)),
    saveSecret: (entryId, draft) => run.promise(services.saveSecret(entryId, draft)),
    saveSecretValues: (entryId, values) => run.promise(services.saveSecretValues(entryId, values)),
    declineSecretAsk: (entryId) => run.promise(services.declineSecretAsk(entryId)),
    answerBrowserHelp: (entryId, outcome) =>
      run.promise(services.answerBrowserHelp(entryId, outcome)),
    openBrowserView: (input) => {
      const { value, release } = hold(services.browserView(input));
      const fire = <E>(effect: Effect.Effect<void, E>) => {
        run.fork(effect.pipe(Effect.ignore));
      };
      const each = <A>(readable: Readable<A | null>, listener: (value: A) => void) =>
        readable.subscribe(() => {
          const next = readable.get();
          if (next !== null) listener(next);
        });
      return {
        state: value.state,
        picture: value.picture,
        probe: value.probe,
        cursor: value.cursor,
        refused: value.refused,
        onProbe: (listener) => each(value.probe, listener),
        onCursor: (listener) => each(value.cursor, listener),
        ack: (sequence) => fire(value.ack(sequence)),
        send: (frame) => fire(value.send(frame)),
        area: (area) => fire(value.area(area)),
        close: release,
      };
    },
    shown: (entryId) => run.promise(services.shown(entryId)),
    connectorApps: {
      open: (viewId) => run.promise(services.connectorApps.open(viewId)),
      callTool: (viewId, name, args, allowed) =>
        run.promise(services.connectorApps.callTool(viewId, name, args, allowed)),
      readResource: (viewId, uri) => run.promise(services.connectorApps.readResource(viewId, uri)),
      setContext: (viewId, context) =>
        run.promise(services.connectorApps.setContext(viewId, context)),
    },
    reconnectNow: () => {
      run.fork(services.reconnectNow);
    },
  };
};
