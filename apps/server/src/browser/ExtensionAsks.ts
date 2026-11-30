// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  BotId,
  type BrowserExtensionAskEntry,
  type BrowserExtensionCard,
  BrowserExtensionId,
  type CommandId,
  Conflict,
  EntryId,
} from "@j3-bots/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { CommandReceipts } from "../commands/CommandReceipts.ts";
import { Entries } from "../entries/Entries.ts";
import { callTarget } from "../turns/callTarget.ts";
import type { CallPlace } from "../turns/callSteps.ts";
import { audienceOfTarget } from "../turns/model.ts";
import { Wakes } from "../turns/Wakes.ts";
import { Browser } from "./Browser.ts";
import { ServerBrowser } from "./server/ServerBrowser.ts";
import { ExtensionDecision } from "./server/storeExtensions.ts";

/**
 * A bot's asks to add an extension from the Chrome Web Store to the person's
 * browsers, or to remove one (decision 0129). Each is a `browser-extension`
 * card where the bot's turn speaks, which shows what the review before the
 * person adds one shows; nothing changes until the person says yes on it,
 * from any device. A yes is then every desktop's to do, now or as it next
 * connects, and the server's browser follows what they run.
 */
export class ExtensionAsks extends Context.Service<
  ExtensionAsks,
  {
    /**
     * A bot asks the person to `ask` the extension `extension` shows, on a
     * card where its turn speaks. Null when its turn speaks nowhere (a
     * routine's, or one that ended); an ask the bot still has open for the
     * extension is the one returned.
     */
    readonly ask: (input: {
      readonly commandId: CommandId;
      readonly botId: BotId;
      readonly place: CallPlace;
      readonly ask: "add" | "remove";
      readonly extension: BrowserExtensionCard;
    }) => Effect.Effect<EntryId | null, Conflict>;
    /** The person's yes on a bot's ask: the change goes to their browsers. `Conflict("card-closed")` once closed. */
    readonly confirm: (input: {
      readonly commandId: CommandId;
      readonly entryId: EntryId;
    }) => Effect.Effect<void, Conflict>;
    /** The person's no on a bot's ask, in the caller's transaction. Whether it was still open. */
    readonly decline: (card: BrowserExtensionAskEntry) => Effect.Effect<boolean>;
    /**
     * Ends each ask of a bot being deleted, in the caller's transaction: its
     * card says so (`withdrawn`), nothing changes, and no bot is woken.
     */
    readonly botRemoved: (botId: BotId) => Effect.Effect<void>;
  }
>()("@j3-bots/server/browser/ExtensionAsks") {}

const AskRow = Schema.Struct({
  entry_id: EntryId,
  bot_id: BotId,
  extension_id: BrowserExtensionId,
});

/** The change a yes on `card` makes. */
const decisionOf = (card: BrowserExtensionAskEntry): ExtensionDecision =>
  card.ask === "add"
    ? {
        _tag: "add",
        extension: {
          id: card.extension.id,
          version: card.extension.version,
          permissions: card.extension.permissions,
          hosts: card.extension.hosts,
        },
      }
    : { _tag: "remove", id: card.extension.id };

export const layer = Layer.effect(
  ExtensionAsks,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const receipts = yield* CommandReceipts;
    const entries = yield* Entries;
    const wakes = yield* Wakes;
    const browser = yield* Browser;
    const serverBrowser = yield* ServerBrowser;
    const targetOfCall = callTarget(sql);

    const asksBy = SqlSchema.findAll({
      Request: BotId,
      Result: AskRow,
      execute: (id) =>
        sql`SELECT entry_id, bot_id, extension_id FROM browser_extension_asks WHERE bot_id = ${id}`,
    });
    const askOf = SqlSchema.findOneOption({
      Request: EntryId,
      Result: AskRow,
      execute: (id) =>
        sql`SELECT entry_id, bot_id, extension_id FROM browser_extension_asks WHERE entry_id = ${id}`,
    });

    /** The bot's card `entryId`, still open, which is closed as `status`. */
    const closeAsk = Effect.fn("ExtensionAsks.closeAsk")(function* (
      entryId: EntryId,
      status: "done" | "declined" | "withdrawn",
    ) {
      yield* sql`DELETE FROM browser_extension_asks WHERE entry_id = ${entryId}`.pipe(Effect.orDie);
      const found = yield* entries.find(entryId);
      if (Option.isNone(found) || found.value.entry._tag !== "browser-extension") {
        return Option.none<BrowserExtensionAskEntry>();
      }
      const card = found.value.entry;
      yield* entries.update({ ...card, status });
      if (status !== "withdrawn") {
        yield* wakes.record([
          {
            botId: card.author.botId,
            kind: "system",
            audience: audienceOfTarget(found.value.target),
            payload: {
              _tag: "browser-extension",
              cardId: card.id,
              ask: card.ask,
              outcome: status,
              extension: card.extension.texts[0].name,
              id: card.extension.id,
            },
            sourceEntryId: card.id,
            hops: 0,
            retryOf: null,
            cause: { _tag: "operator" },
          },
        ]);
      }
      return Option.some(card);
    });

    const ask = Effect.fn("ExtensionAsks.ask")(function* (input: {
      readonly commandId: CommandId;
      readonly botId: BotId;
      readonly place: CallPlace;
      readonly ask: "add" | "remove";
      readonly extension: BrowserExtensionCard;
    }) {
      return yield* receipts.once({
        commandId: input.commandId,
        method: "browser.askExtension",
        payload: { botId: input.botId, ask: input.ask, id: input.extension.id },
        result: Schema.NullOr(EntryId),
        apply: Effect.gen(function* () {
          const open = (yield* asksBy(input.botId).pipe(Effect.orDie)).find(
            (each) => each.extension_id === input.extension.id,
          );
          if (open !== undefined) return open.entry_id;
          const target = yield* targetOfCall(input.botId, input.place);
          if (target === null) return null;
          const card = yield* entries.append({
            target,
            entry: {
              _tag: "browser-extension",
              author: { _tag: "bot", botId: input.botId },
              ask: input.ask,
              extension: input.extension,
              status: "pending",
            },
          });
          yield* sql`
            INSERT INTO browser_extension_asks (entry_id, bot_id, extension_id)
            VALUES (${card.id}, ${input.botId}, ${input.extension.id})
          `.pipe(Effect.orDie);
          return card.id;
        }),
      });
    });

    const confirm = Effect.fn("ExtensionAsks.confirm")(function* (input: {
      readonly commandId: CommandId;
      readonly entryId: EntryId;
    }) {
      const decision = yield* receipts.once({
        commandId: input.commandId,
        method: "card.answer",
        payload: { entryId: input.entryId, answer: "browser-extension" },
        result: ExtensionDecision,
        apply: Effect.gen(function* () {
          if (Option.isNone(yield* askOf(input.entryId).pipe(Effect.orDie))) {
            return yield* new Conflict({ reason: "card-closed" });
          }
          const card = yield* closeAsk(input.entryId, "done");
          if (Option.isNone(card)) return yield* new Conflict({ reason: "card-closed" });
          return decisionOf(card.value);
        }),
      });
      // Outside the database, once the card is closed: a retry that finds
      // the receipt decides the same again, which changes nothing more.
      yield* serverBrowser.storeExtensions.decide(decision);
      yield* browser.extensionsDecided;
    });

    const decline = Effect.fn("ExtensionAsks.decline")(function* (card: BrowserExtensionAskEntry) {
      if (Option.isNone(yield* askOf(card.id).pipe(Effect.orDie))) return false;
      yield* closeAsk(card.id, "declined");
      return true;
    });

    const botRemoved = Effect.fn("ExtensionAsks.botRemoved")(function* (botId: BotId) {
      for (const each of yield* asksBy(botId).pipe(Effect.orDie)) {
        yield* closeAsk(each.entry_id, "withdrawn");
      }
    });

    return ExtensionAsks.of({ ask, confirm, decline, botRemoved });
  }),
);
