// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert } from "@effect/vitest";
import type { FakeUser } from "@j3-bots/channel-telegram/testing";
import type { TelegramStatus } from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";
import { Telegram } from "../channels/telegram/Telegram.ts";
import { TestBotApi } from "./telegram.ts";
import { createBot, eventually } from "./turns.ts";

// The person's Telegram, set up through the fake Bot API (`TestBotApi`): their
// hub, their account linked through it, and a bot of theirs on Telegram.

/** The person, as Telegram knows them. */
export const person: FakeUser = {
  id: 424_242,
  is_bot: false,
  first_name: "Rita",
  language_code: "en",
};

export const statusNow = Effect.gen(function* () {
  const status = yield* Stream.runHead((yield* Telegram).status);
  if (Option.isNone(status)) return yield* Effect.die("Telegram reports no status");
  return status.value;
});

export const statusWhere = (holds: (status: TelegramStatus) => boolean) =>
  eventually(
    statusNow.pipe(Effect.map((status) => (holds(status) ? Option.some(status) : Option.none()))),
  );

/**
 * A hub set up and the person's account linked through it. The hub is made
 * as BotFather makes one, with Bot Management Mode off, which J3 Bots turns on.
 */
export const linked = Effect.gen(function* () {
  const fake = yield* TestBotApi;
  const telegram = yield* Telegram;
  const hub = fake.createBot({ username: "rita_hub_bot", name: "Rita's hub" });
  assert.deepStrictEqual(yield* telegram.setHub(Redacted.make(hub.token)), { _tag: "saved" });
  const code = new URL((yield* telegram.startLink).url).searchParams.get("start") ?? "";
  fake.sendText(hub.token, person, `/start ${code}`);
  const status = yield* statusWhere((each) => each.account !== null);
  return { fake, telegram, hub, code, status };
});

/** A bot of the person's with a Telegram bot the hub created, the person linked. */
export const onTelegram = Effect.gen(function* () {
  const { fake, telegram, hub, status } = yield* linked;
  const bot = yield* createBot("Lia");
  yield* telegram.addBot(bot.id);
  const created = fake.createManagedBot(hub.token, person, { username: "lia_j3bot", name: "Lia" });
  yield* statusWhere((each) => each.bots.some((one) => one.botId === bot.id));
  return { fake, hub, bot, token: created.token, telegramId: created.user.id, status };
});
