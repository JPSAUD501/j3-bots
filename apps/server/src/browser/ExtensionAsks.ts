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
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import * as Stream from "effect/Stream";
import { CommandReceipts } from "../commands/CommandReceipts.ts";
import { Entries } from "../entries/Entries.ts";
import { callTarget, changeTarget } from "../turns/callTarget.ts";
import type { CallPlace } from "../turns/callSteps.ts";
import { audienceOfTarget } from "../turns/model.ts";
import { Wakes } from "../turns/Wakes.ts";
import { Browser } from "./Browser.ts";
import { ServerBrowser } from "./server/ServerBrowser.ts";
import { ExtensionDecision, MAX_WAITING_CHANGES, type NotAdded } from "./server/storeExtensions.ts";

/**
 * A bot's asks to add an extension from the Chrome Web Store to the person's
 * browsers, or to remove one (decision 0129). Each is a `browser-extension`
 * card where the bot's turn speaks, which shows what the review before the
 * person adds one shows; nothing changes until the person says yes on it,
 * from any device. A yes is then every desktop's to do, now or as it next
 * connects, and the server's browser follows what they run.
 *
 * A yes is kept in the transaction that closes its card
 * (`browser_extension_decisions`), and handed on to the desktops from
 * there, in the order given, once it is kept: should the server stop
 * between the two, it hands it on as it next starts, and a yes answered
 * again from its receipt is never handed on twice. The latest yes for each
 * extension stays, so an add a desktop drops later is told to the person
 * and to the bot that asked.
 */
export class ExtensionAsks extends Context.Service<
  ExtensionAsks,
  {
    /**
     * A bot asks the person to `ask` the extension `extension` shows, on a
     * card where its turn speaks. An ask the bot still has open for the
     * extension is the one answered, when it is the same ask.
     */
    readonly ask: (input: {
      readonly commandId: CommandId;
      readonly botId: BotId;
      readonly place: CallPlace;
      readonly ask: "add" | "remove";
      readonly extension: BrowserExtensionCard;
    }) => Effect.Effect<AskOutcome, Conflict>;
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
    /**
     * A bot turned `extension` on or off for `site` with the extension's own
     * switch: a notice where its turn speaks, or in its conversation for a
     * routine's turn, since it reaches the person's tabs of that site too.
     */
    readonly siteTurned: (input: {
      readonly botId: BotId;
      readonly place: CallPlace;
      readonly extension: string;
      readonly site: string;
      readonly on: boolean;
    }) => Effect.Effect<void>;
  }
>()("@j3-bots/server/browser/ExtensionAsks") {}

/**
 * How a bot's ask went: its card, or why there is none. `speaks-nowhere`:
 * its turn speaks to no one (a routine's, or one that ended). `other-open`:
 * it has the other ask open for the extension. `too-many`: the changes
 * waiting for a desktop and the asks open could pass what one desktop is
 * given at once.
 */
export const AskOutcome = Schema.Union([
  Schema.TaggedStruct("asked", { entryId: EntryId }),
  Schema.TaggedStruct("speaks-nowhere", {}),
  Schema.TaggedStruct("other-open", { ask: Schema.Literals(["add", "remove"]) }),
  Schema.TaggedStruct("too-many", {}),
]);
export type AskOutcome = typeof AskOutcome.Type;

const AskRow = Schema.Struct({
  entry_id: EntryId,
  bot_id: BotId,
  extension_id: BrowserExtensionId,
  ask: Schema.Literals(["add", "remove"]),
});

const DecisionRow = Schema.Struct({
  seq: Schema.Number,
  extension_id: BrowserExtensionId,
  decision: Schema.fromJsonString(ExtensionDecision),
});
const encodeDecision = Schema.encodeEffect(Schema.fromJsonString(ExtensionDecision));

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
    const targetOfChange = changeTarget(sql);

    const asksBy = SqlSchema.findAll({
      Request: BotId,
      Result: AskRow,
      execute: (id) =>
        sql`SELECT entry_id, bot_id, extension_id, ask FROM browser_extension_asks WHERE bot_id = ${id}`,
    });
    const askOf = SqlSchema.findOneOption({
      Request: EntryId,
      Result: AskRow,
      execute: (id) =>
        sql`SELECT entry_id, bot_id, extension_id, ask FROM browser_extension_asks WHERE entry_id = ${id}`,
    });
    const openAsks = SqlSchema.findOne({
      Request: Schema.Void,
      Result: Schema.Struct({ open: Schema.Number }),
      execute: () => sql`SELECT count(*) AS open FROM browser_extension_asks`,
    });
    const undelivered = SqlSchema.findAll({
      Request: Schema.Void,
      Result: DecisionRow,
      execute: () =>
        sql`SELECT seq, extension_id, decision FROM browser_extension_decisions WHERE delivered = 0 ORDER BY seq`,
    });
    const lastAddOf = SqlSchema.findOneOption({
      Request: BrowserExtensionId,
      Result: Schema.Struct({ entry_id: EntryId }),
      execute: (id) => sql`
        SELECT entry_id FROM browser_extension_decisions
        WHERE extension_id = ${id} AND ask = 'add'
        ORDER BY seq DESC LIMIT 1
      `,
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
        result: AskOutcome,
        apply: Effect.gen(function* () {
          const open = (yield* asksBy(input.botId).pipe(Effect.orDie)).find(
            (each) => each.extension_id === input.extension.id,
          );
          if (open !== undefined)
            return open.ask === input.ask
              ? ({ _tag: "asked", entryId: open.entry_id } as const)
              : ({ _tag: "other-open", ask: open.ask } as const);
          // Every open ask may become a change for every desktop.
          const { open: asked } = yield* openAsks(undefined).pipe(Effect.orDie);
          if ((yield* serverBrowser.storeExtensions.mostWaiting) + asked >= MAX_WAITING_CHANGES)
            return { _tag: "too-many" } as const;
          const target = yield* targetOfCall(input.botId, input.place);
          if (target === null) return { _tag: "speaks-nowhere" } as const;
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
            INSERT INTO browser_extension_asks (entry_id, bot_id, extension_id, ask)
            VALUES (${card.id}, ${input.botId}, ${input.extension.id}, ${input.ask})
          `.pipe(Effect.orDie);
          return { _tag: "asked", entryId: card.id } as const;
        }),
      });
    });

    /**
     * Hands each yes kept and not yet handed on to the desktops, in the
     * order given, then forgets the earlier yeses for the same extension.
     */
    const delivering = yield* Semaphore.make(1);
    const deliver = delivering.withPermits(1)(
      Effect.gen(function* () {
        const waiting = yield* undelivered(undefined).pipe(Effect.orDie);
        for (const row of waiting) {
          yield* serverBrowser.storeExtensions.decide(row.decision);
          yield* sql`
            UPDATE browser_extension_decisions SET delivered = 1 WHERE seq = ${row.seq}
          `.pipe(Effect.orDie);
          yield* sql`
            DELETE FROM browser_extension_decisions
            WHERE extension_id = ${row.extension_id} AND seq < ${row.seq}
          `.pipe(Effect.orDie);
        }
        if (waiting.length > 0) yield* browser.extensionsDecided;
      }),
    );

    const confirm = Effect.fn("ExtensionAsks.confirm")(function* (input: {
      readonly commandId: CommandId;
      readonly entryId: EntryId;
    }) {
      yield* receipts.once({
        commandId: input.commandId,
        method: "card.answer",
        payload: { entryId: input.entryId, answer: "browser-extension" },
        result: Schema.Void,
        apply: Effect.gen(function* () {
          const open = yield* askOf(input.entryId).pipe(Effect.orDie);
          if (Option.isNone(open)) return yield* new Conflict({ reason: "card-closed" });
          const card = yield* closeAsk(input.entryId, "done");
          if (Option.isNone(card)) return yield* new Conflict({ reason: "card-closed" });
          const decision = yield* encodeDecision(decisionOf(card.value)).pipe(Effect.orDie);
          yield* sql`
            INSERT INTO browser_extension_decisions (entry_id, extension_id, ask, decision)
            VALUES (${card.value.id}, ${card.value.extension.id}, ${card.value.ask}, ${decision})
          `.pipe(Effect.orDie);
        }),
      });
      // Outside the database, once the yes is kept there: a yes answered again from its
      // receipt was handed on already, or is with those still waiting.
      yield* deliver;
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

    const siteTurned = Effect.fn("ExtensionAsks.siteTurned")(function* (input: {
      readonly botId: BotId;
      readonly place: CallPlace;
      readonly extension: string;
      readonly site: string;
      readonly on: boolean;
    }) {
      const target = yield* targetOfChange(input.botId, input.place);
      if (target === null) return;
      yield* entries.append({
        target,
        entry: {
          _tag: "notice",
          author: { _tag: "system" },
          notice: {
            _tag: "extension-site",
            botId: input.botId,
            extension: input.extension,
            site: input.site,
            on: input.on,
          },
          retryable: false,
        },
      });
    });

    /**
     * An add the person said yes to was dropped for every desktop: a notice
     * where its card is, and the bot that asked is woken, so both know it
     * was not added. One whose card is gone is told to no one.
     */
    const notAdded = Effect.fn("ExtensionAsks.notAdded")(
      function* ({ id, reason }: NotAdded) {
        const last = yield* lastAddOf(id).pipe(Effect.orDie);
        if (Option.isNone(last)) return;
        const found = yield* entries.find(last.value.entry_id);
        if (Option.isNone(found) || found.value.entry._tag !== "browser-extension") return;
        const card = found.value.entry;
        const extension = card.extension.texts[0].name;
        yield* entries.append({
          target: found.value.target,
          entry: {
            _tag: "notice",
            author: { _tag: "system" },
            notice: {
              _tag: "extension-not-added",
              botId: card.author.botId,
              extension,
              reason,
            },
            retryable: false,
          },
        });
        yield* wakes.record([
          {
            botId: card.author.botId,
            kind: "system",
            audience: audienceOfTarget(found.value.target),
            payload: {
              _tag: "browser-extension-not-added",
              cardId: card.id,
              reason,
              extension,
              id: card.extension.id,
            },
            sourceEntryId: card.id,
            hops: 0,
            retryOf: null,
            cause: { _tag: "operator" },
          },
        ]);
      },
      sql.withTransaction,
      Effect.catchCause((cause) => Effect.logWarning("An extension not added was not told", cause)),
    );

    // What a stop left between a kept yes and its desktops, and each add dropped from now on.
    yield* Effect.forkScoped(
      deliver.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("The yeses kept for the desktops were not handed on", cause),
        ),
      ),
    );
    yield* Effect.forkScoped(Stream.runForEach(browser.extensionsNotAdded, notAdded));

    return ExtensionAsks.of({ ask, confirm, decline, botRemoved, siteTurned });
  }),
);
