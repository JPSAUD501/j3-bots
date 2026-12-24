// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import * as Server from "@j3-bots/server/testing";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Socket from "effect/socket/Socket";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { makeMiniApp, type MiniAppState } from "../src/miniApp/MiniApp.ts";
import { alwaysForeground, Network } from "../src/ports.ts";
import { type Readable, waitFor } from "../src/Store.ts";
import type { Synced } from "../src/stores/synced.ts";

// A Mini App's client against the server's own routes and Mini App socket
// (decision 0136), with Telegram faked and its signature made by a key the
// test holds in Telegram's place. The server is set up on the test clock;
// the client runs on the wall's, as its sockets do.

/** The server, and Node's own `fetch` and `WebSocket` to reach it, always online. */
const world = Layer.mergeAll(
  Server.miniAppLayer,
  FetchHttpClient.layer,
  Socket.layerWebSocketConstructorGlobal,
  SecureRandom.layerWebCrypto,
  alwaysForeground,
  Layer.succeed(Network, Network.of({ status: Effect.succeed("online"), changes: Stream.never })),
);

/** The bot's Mini App, opened by the person in Telegram now. */
const openMiniApp = Effect.gen(function* () {
  const { bot, token } = yield* Server.onTelegram;
  const origin = yield* Server.origin;
  const initData = yield* Server.miniAppInitData(token);
  const miniApp = yield* TestClock.withLive(makeMiniApp(origin, { botId: bot.id, initData }));
  return { bot, miniApp };
});

/**
 * Waits until `readable` is ready and `holds`, moving the server's test clock
 * on meanwhile: the server lets a bot's changes settle before it sends the
 * panel again.
 */
const readyValue = <A>(readable: Readable<Synced<A>>, holds: (value: A) => boolean) =>
  waitFor(readable, (synced) => synced._tag === "ready" && holds(synced.value)).pipe(
    Effect.raceFirst(
      TestClock.adjust("250 millis").pipe(
        Effect.andThen(TestClock.withLive(Effect.sleep("10 millis"))),
        Effect.forever,
      ),
    ),
  );

it.effect("follows its bot's panel, and turns the bot's browser off from it", () =>
  Effect.gen(function* () {
    const { bot, miniApp } = yield* openMiniApp;
    yield* readyValue(miniApp.panel, (panel) => panel.bot.id === bot.id && panel.bot.browser);
    assert.strictEqual(miniApp.state.get()._tag, "connected");

    const off = yield* Effect.forkChild(miniApp.setBrowser(false), { startImmediately: true });
    const shown = miniApp.panel.get();
    assert.isTrue(shown._tag === "ready" && !shown.value.bot.browser);
    assert.isTrue(yield* Fiber.join(off));
    yield* readyValue(miniApp.panel, (panel) => !panel.bot.browser);
  }).pipe(Effect.scoped, Effect.provide(world)),
);

it.effect("ends once its bot is taken off Telegram, and tries no more", () =>
  Effect.gen(function* () {
    const { bot, miniApp } = yield* openMiniApp;
    yield* readyValue(miniApp.panel, () => true);

    yield* (yield* Server.Telegram).removeBot(bot.id);
    // The server closes the socket. Trying again now, Telegram's proof is refused.
    yield* waitFor(miniApp.state, (state: MiniAppState) => state._tag !== "connected");
    yield* miniApp.reconnectNow;
    yield* waitFor(miniApp.state, (state: MiniAppState) => state._tag === "ended");
    assert.isFalse(yield* miniApp.stop);
  }).pipe(Effect.scoped, Effect.provide(world)),
);
