// SPDX-License-Identifier: AGPL-3.0-or-later
import { TelegramApiFailed, TelegramBotApi, layerAt } from "@j3-bots/channel-telegram";
import { FakeBotApi } from "@j3-bots/channel-telegram/testing";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

/**
 * A Bot API that never answers, for every test that does not use Telegram:
 * none sets Telegram up, so none calls it, and none reaches the network.
 */
export const unreachable = Layer.succeed(
  TelegramBotApi,
  TelegramBotApi.of({
    call: (_token, method) => Effect.fail(new TelegramApiFailed({ method, reason: "unavailable" })),
    upload: (_token, method) =>
      Effect.fail(new TelegramApiFailed({ method, reason: "unavailable" })),
    setProfilePhoto: () =>
      Effect.fail(new TelegramApiFailed({ method: "setMyProfilePhoto", reason: "unavailable" })),
    download: () =>
      Effect.fail(new TelegramApiFailed({ method: "getFile", reason: "unavailable" })),
  }),
);

/** The fake Bot API the server talks to in a test, which the test drives. */
export class TestBotApi extends Context.Service<TestBotApi, FakeBotApi.FakeBotApi>()(
  "@j3-bots/server/testing/telegram/TestBotApi",
) {}

/**
 * A fake Bot API on loopback, and the server's client of it: a test drives
 * Telegram's side through `TestBotApi`, as a person and Telegram would.
 */
export const fake = Layer.unwrap(
  Effect.gen(function* () {
    const api = yield* FakeBotApi.make;
    return Layer.merge(
      Layer.succeed(TestBotApi, api),
      layerAt(api.origin).pipe(Layer.provide(FetchHttpClient.layer)),
    );
  }),
);
