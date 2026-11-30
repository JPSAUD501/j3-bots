// SPDX-License-Identifier: AGPL-3.0-or-later
import type {
  BotId,
  EntryId,
  TelegramLink,
  TelegramStatus,
  TelegramToken,
  TelegramTokenSaved,
} from "@j3-bots/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { Connection } from "../connection/Connection.ts";
import { type IntentResult, intentResult } from "../intents/Actions.ts";
import { Cell, type Readable } from "../Store.ts";
import { Roster } from "./Roster.ts";
import { loading, markStale, ready, type Synced } from "./synced.ts";

/**
 * Telegram as a channel to the person's bots (decision 0133), live on every
 * socket of a server whose roster snapshot says it has it, and the person's
 * changes to it: the hub, the linked account, and each bot's Telegram bot.
 * A token goes from the input to the socket and is kept nowhere.
 */
export class Telegram extends Context.Service<
  Telegram,
  {
    /** Whether the server has Telegram: only then is it offered. */
    readonly supported: Readable<boolean>;
    readonly state: Readable<Synced<TelegramStatus>>;
    /** Checks the hub's token with Telegram and saves it, replacing a hub there was. */
    readonly setHub: (token: TelegramToken) => Effect.Effect<IntentResult<TelegramTokenSaved>>;
    /** Forgets the hub, the linked account and every bot's Telegram bot. */
    readonly disconnect: Effect.Effect<IntentResult>;
    /** A one-time link that links the Telegram account that opens it. */
    readonly startLink: Effect.Effect<IntentResult<TelegramLink>>;
    readonly unlink: Effect.Effect<IntentResult>;
    /** A link to Telegram's own window, where the person confirms the bot's Telegram bot. */
    readonly addBot: (botId: BotId) => Effect.Effect<IntentResult<TelegramLink>>;
    readonly setBotToken: (
      botId: BotId,
      token: TelegramToken,
    ) => Effect.Effect<IntentResult<TelegramTokenSaved>>;
    /** A new token from the hub for the bot's Telegram bot, which it created. */
    readonly reconnectBot: (botId: BotId) => Effect.Effect<IntentResult>;
    /** Sends again what Telegram refused of the bot's entry there (`TelegramSummary.undelivered`). */
    readonly retryDelivery: (botId: BotId, entryId: EntryId) => Effect.Effect<IntentResult>;
    readonly removeBot: (botId: BotId) => Effect.Effect<IntentResult>;
  }
>()("@j3-bots/client-runtime/stores/Telegram") {}

export const layer = Layer.effect(
  Telegram,
  Effect.gen(function* () {
    const connection = yield* Connection;
    const roster = yield* Roster;
    const state = new Cell<Synced<TelegramStatus>>(loading);

    yield* connection
      .eachSession((client) =>
        // An older server has no Telegram: nothing is asked of it.
        roster.telegramOn(client).pipe(
          Effect.andThen((has) =>
            has
              ? client["telegram.subscribe"]().pipe(
                  Stream.runForEach((status) => Effect.sync(() => state.set(ready(status)))),
                )
              : Effect.void,
          ),
          Effect.ensuring(Effect.sync(() => state.update(markStale))),
        ),
      )
      .pipe(Effect.forkScoped);

    const setHub = Effect.fn("Telegram.setHub")(function* (token: TelegramToken) {
      return yield* connection
        .call((client) => client["telegram.setHub"]({ token }))
        .pipe(Effect.exit, Effect.map(intentResult));
    });
    const addBot = Effect.fn("Telegram.addBot")(function* (botId: BotId) {
      return yield* connection
        .call((client) => client["telegram.addBot"]({ botId }))
        .pipe(Effect.exit, Effect.map(intentResult));
    });
    const setBotToken = Effect.fn("Telegram.setBotToken")(function* (
      botId: BotId,
      token: TelegramToken,
    ) {
      return yield* connection
        .call((client) => client["telegram.setBotToken"]({ botId, token }))
        .pipe(Effect.exit, Effect.map(intentResult));
    });
    const reconnectBot = Effect.fn("Telegram.reconnectBot")(function* (botId: BotId) {
      return yield* connection
        .call((client) => client["telegram.reconnectBot"]({ botId }))
        .pipe(Effect.exit, Effect.map(intentResult));
    });
    const retryDelivery = Effect.fn("Telegram.retryDelivery")(function* (
      botId: BotId,
      entryId: EntryId,
    ) {
      return yield* connection
        .call((client) => client["telegram.retryDelivery"]({ botId, entryId }))
        .pipe(Effect.exit, Effect.map(intentResult));
    });
    const removeBot = Effect.fn("Telegram.removeBot")(function* (botId: BotId) {
      return yield* connection
        .call((client) => client["telegram.removeBot"]({ botId }))
        .pipe(Effect.exit, Effect.map(intentResult));
    });

    return Telegram.of({
      supported: roster.telegram,
      state,
      setHub,
      disconnect: connection
        .call((client) => client["telegram.disconnect"]())
        .pipe(Effect.exit, Effect.map(intentResult)),
      startLink: connection
        .call((client) => client["telegram.startLink"]())
        .pipe(Effect.exit, Effect.map(intentResult)),
      unlink: connection
        .call((client) => client["telegram.unlink"]())
        .pipe(Effect.exit, Effect.map(intentResult)),
      addBot,
      setBotToken,
      reconnectBot,
      retryDelivery,
      removeBot,
    });
  }),
);
