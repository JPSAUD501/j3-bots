// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type BrowserTab,
  type BrowserTabRef,
  type BotId,
  type SharedBrowserTab,
  HTTP_PATHS,
} from "@j3-bots/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as Socket from "effect/socket/Socket";
import { Connection, ReconnectPolicy } from "../connection/Connection.ts";
import { Actions, type IntentResult, intentResult } from "../intents/Actions.ts";
import { Lifecycle, Network } from "../ports.ts";
import type { Readable } from "../Store.ts";
import {
  type BrowserView,
  BrowserViewEnded,
  type BrowserViewSize,
  browserViewOf,
} from "./browserView.ts";
import { type Loaded, makeLive } from "./reads.ts";
import { Roster } from "./Roster.ts";

// The browser as a client follows it: the list of one bot's tabs, or of
// every tab on a server that shares them, on the RPC socket, and one tab's
// pictures and control, on a media socket of its own (`HTTP_PATHS.browser`).
// A picture is held in memory only until the next replaces it: nothing of
// the page is kept on the device.

/**
 * The browser: a bot's tabs and every tab, live while held, views of one tab
 * each, for as long as their scope lives, and opening and closing tabs.
 * Closing a view closes its socket and nothing else: a tab this device holds
 * stays its own until its hold ends.
 */
export class Browser extends Context.Service<
  Browser,
  {
    readonly tabs: (
      botId: BotId,
    ) => Effect.Effect<Readable<Loaded<ReadonlyArray<BrowserTab>>>, never, Scope.Scope>;
    /**
     * Every tab, the person's own and private ones included. Stays loading
     * on a server that does not share its tabs (`Roster.sharedBrowser`).
     */
    readonly allTabs: Effect.Effect<
      Readable<Loaded<ReadonlyArray<SharedBrowserTab>>>,
      never,
      Scope.Scope
    >;
    /** Opens a tab for the person, at `url` or blank, where a new tab opens. */
    readonly open: (url: string | null) => Effect.Effect<IntentResult<BrowserTabRef>>;
    /** Closes a tab for the person. */
    readonly close: (ref: BrowserTabRef) => Effect.Effect<IntentResult>;
    /**
     * Has the bots wait for the person here on a tab (`wait`), or gives it back to them now, for a
     * device that shows the page itself. Only on a server that takes it (`Roster.browserHolds`).
     */
    readonly hold: (ref: BrowserTabRef, wait: boolean) => Effect.Effect<IntentResult>;
    readonly view: (input: {
      readonly ref: BrowserTabRef;
      readonly size: () => BrowserViewSize;
    }) => Effect.Effect<BrowserView, never, Scope.Scope>;
  }
>()("@j3-bots/client-runtime/stores/Browser") {}

export const layer = Layer.effect(
  Browser,
  Effect.gen(function* () {
    const connection = yield* Connection;
    const scope = yield* Scope.Scope;
    const lifecycle = yield* Lifecycle;
    const network = yield* Network;
    const makeWebSocket = yield* Socket.WebSocketConstructor;
    const policy = yield* ReconnectPolicy;
    const roster = yield* Roster;
    const actions = yield* Actions;

    const tabs = makeLive<BotId, ReadonlyArray<BrowserTab>>({
      scope,
      connection,
      keyOf: (botId) => botId,
      follow: (botId, client, set) =>
        client["browser.subscribe"]({ botId }).pipe(
          Stream.runForEach((frame) => set(() => frame.tabs)),
        ),
    });

    const shared = makeLive<"all", ReadonlyArray<SharedBrowserTab>>({
      scope,
      connection,
      keyOf: (key) => key,
      follow: (_key, client, set) =>
        roster
          .sharedBrowserOn(client)
          .pipe(
            Effect.flatMap((on) =>
              on
                ? client["browser.subscribeAll"]().pipe(
                    Stream.runForEach((frame) => set(() => frame.tabs)),
                  )
                : Effect.never,
            ),
          ),
    });

    const open = Effect.fn("Browser.open")(function* (url: string | null) {
      const commandId = yield* actions.commandId;
      return yield* connection
        .call((client) => client["browser.open"](url === null ? { commandId } : { commandId, url }))
        .pipe(
          Effect.map(({ ref }) => ref),
          Effect.exit,
          Effect.map(intentResult),
        );
    });

    const close = Effect.fn("Browser.close")(function* (ref: BrowserTabRef) {
      const commandId = yield* actions.commandId;
      return yield* connection
        .call((client) => client["browser.close"]({ commandId, ref }))
        .pipe(Effect.exit, Effect.map(intentResult));
    });

    const hold = Effect.fn("Browser.hold")(function* (ref: BrowserTabRef, wait: boolean) {
      return yield* connection
        .call((client) => client["browser.hold"]({ ref, wait }))
        .pipe(Effect.exit, Effect.map(intentResult));
    });

    const openView = browserViewOf({ lifecycle, network, makeWebSocket, policy });
    const view = (input: { readonly ref: BrowserTabRef; readonly size: () => BrowserViewSize }) =>
      openView({
        ...input,
        address: (query) =>
          connection
            .socketAddress(HTTP_PATHS.browser, query)
            .pipe(
              Effect.catchTag("NotPaired", () =>
                Effect.fail(new BrowserViewEnded({ status: "failed" })),
              ),
            ),
      });

    return Browser.of({
      tabs: tabs.acquire,
      allTabs: shared.acquire("all"),
      open,
      close,
      hold,
      view,
    });
  }),
);
