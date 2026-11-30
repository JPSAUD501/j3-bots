// SPDX-License-Identifier: AGPL-3.0-or-later
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert } from "@effect/vitest";
import { parseBotToken } from "@j3-bots/channel-telegram";
import { makeWebAppSigner } from "@j3-bots/channel-telegram/testing";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as MiniAppSocket from "../channels/telegram/MiniAppSocket.ts";
import { TelegramWebAppKey } from "../channels/telegram/Telegram.ts";
import * as Http from "../http.ts";
import * as Ports from "../system/Ports.ts";
import * as RefusedNames from "../web/RefusedNames.ts";
import * as TestDomain from "./domain.ts";
import { person } from "./telegramAccount.ts";
import * as TestUpdates from "./update.ts";

// The server as a Mini App meets it (decision 0136), for client tests: its
// HTTP routes and the Mini App socket over the fake Bot API, which takes
// `initData` signed by a key the test holds in place of Telegram's.

/** Telegram, as these tests sign for it. */
const telegram = makeWebAppSigner();

/** The server's routes and the Mini App socket on a free loopback port, with Telegram. */
export const miniAppLayer = Ports.serve(
  Layer.mergeAll(Http.routes, MiniAppSocket.routes),
  NodeHttpServer.layerTest,
  { logAddress: false },
).pipe(
  Layer.provide([TestUpdates.layer, RefusedNames.layer]),
  Layer.provideMerge(
    TestDomain.layerWithTelegram.pipe(
      Layer.provide(Layer.succeed(TelegramWebAppKey, telegram.telegramKey)),
    ),
  ),
);

/** What Telegram gives the Mini App of the Telegram bot with `token` as the person opens it now. */
export const miniAppInitData = (token: string) =>
  Effect.map(DateTime.now, (now) =>
    telegram.initData({
      token: parseBotToken(token) ?? assert.fail(`not a token: ${token}`),
      user: { id: person.id, first_name: person.first_name },
      openedAt: now,
    }),
  );
