// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type BotToken,
  MAX_TEXT_LENGTH,
  type Message,
  type TelegramApiFailed,
  TelegramBotApi,
  WIDGET_ANSWER_SECONDS,
  type WidgetQuery,
} from "@j3-bots/channel-telegram";
import {
  AppRecordId,
  type BotId,
  CommandId,
  type CommandError,
  type TelegramWidget,
} from "@j3-bots/contracts";
import { type I18n, createI18n, widgetSummary } from "@j3-bots/i18n";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FiberMap from "effect/FiberMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import { AppData } from "../../../apps/AppData.ts";
import { BotApps } from "../../../apps/BotApps.ts";
import { BotStore } from "../../../bots/BotStore.ts";
import { Entries } from "../../../entries/Entries.ts";
import { Routines } from "../../../routines/Routines.ts";
import { type AccountRow, type BotRow, makeStore } from "../store.ts";
import {
  type WidgetState,
  appFields,
  botColors,
  envelopeOf,
  fits,
  ordered,
  routineFields,
  staticFields,
  stateText,
} from "./state.ts";
import { isLive, templateOf } from "./templates.ts";

// Widgets in a bot's Telegram conversation (decision 0137): sending one, and
// answering what it asks. A query comes with `from` as Telegram authenticated
// it, and is answered only for the linked account, in the private chat, on a
// message of this bot's that has a widget; what it asks is one of the few
// things that widget does, on the bot's own routine or a collection of an app
// it made, checked as the Mini App checks them (`MiniAppSocket`). Anything
// else is answered with a refusal the widget shows, never left to time out.

/** What a widget of a message asks, as its template sends it. */
type Action =
  | { readonly _tag: "state" }
  | { readonly _tag: "run" }
  | { readonly _tag: "enable"; readonly enabled: boolean }
  | { readonly _tag: "check"; readonly recordId: AppRecordId; readonly checked: boolean };

const decodeRecordId = Schema.decodeUnknownOption(AppRecordId);

/** The action `data` asks of `widget`, or null for anything that widget does not do. */
const actionOf = (widget: TelegramWidget, data: string): Action | null => {
  if (data === "s") return isLive(widget._tag) ? { _tag: "state" } : null;
  switch (widget._tag) {
    case "routine":
      if (data === "run") return { _tag: "run" };
      if (data === "pause") return { _tag: "enable", enabled: false };
      if (data === "resume") return { _tag: "enable", enabled: true };
      return null;
    case "app": {
      const check = /^c([01]):(.+)$/.exec(data);
      const recordId = check === null ? Option.none() : decodeRecordId(check[2]);
      return check === null || Option.isNone(recordId)
        ? null
        : { _tag: "check", recordId: recordId.value, checked: check[1] === "1" };
    }
    default:
      return null;
  }
};

/**
 * Why a query was not done, as the widget's labels name it: `late` for a
 * tap that may have waited past Telegram's 15 s, which is never acted on.
 */
type Refusal = "no" | "gone" | "err" | "late";

/** What a query's answer carries, and whether the widget's chat state is to be written again. */
interface Done {
  readonly answer: WidgetState;
  readonly changed: boolean;
}

/**
 * How long a query's work may take from when its batch of updates came, so
 * its answer goes within Telegram's 15 s.
 */
const WORK_WITHIN = Duration.seconds(WIDGET_ANSWER_SECONDS - 3);

/** How many queries are worked on at once; the rest wait their turn. */
const AT_ONCE = 4;

/** When a query's batch of updates came, as `getUpdates` returned it. */
export interface Received {
  /** When, in epoch milliseconds. */
  readonly at: number;
  /**
   * Whether J3 Bots read nothing for longer than a query lives just before
   * it asked for the batch, as after a restart or a failure: a query in it
   * may be older than Telegram's 15 s, and was tapped then.
   */
  readonly late: boolean;
}

/**
 * Whether a batch asked for at `asked` may hold queries past their 15 s:
 * nothing was read for longer than that since the last batch came back at
 * `returned`, or none has since the poll began. Within one long poll Telegram
 * answers as an update comes, so a batch asked for right after the last one
 * holds only what came since.
 */
export const lateBatch = (returned: number | null, asked: number): boolean =>
  returned === null ||
  asked - returned > Duration.toMillis(Duration.seconds(WIDGET_ANSWER_SECONDS));

/** The summary of `widget`, as Telegram shows it where it refuses the widget. */
const fallbackOf = (widget: TelegramWidget, i18n: I18n) => {
  const { title, lines } = widgetSummary(widget, i18n);
  const text = [title, ...lines].join("\n").slice(0, MAX_TEXT_LENGTH);
  return {
    text,
    entities: [{ type: "bold", offset: 0, length: Math.min(title.length, text.length) }],
  };
};

export class TelegramWidgets extends Context.Service<
  TelegramWidgets,
  {
    /**
     * Sends `widget` to the person: the message Telegram made of it, or of
     * its summary when Telegram refuses the widget for good, or what it
     * names is no longer the bot's. A failure that may pass, a block or a
     * revoked token fails as the call did.
     */
    readonly send: (input: {
      readonly token: BotToken;
      readonly chatId: number;
      readonly botId: BotId;
      readonly widget: TelegramWidget;
      readonly i18n: I18n;
      readonly silent: boolean;
    }) => Effect.Effect<Message, TelegramApiFailed>;
    /**
     * Starts answering a widget's query to the bot of `row`, doing what it
     * asks when it may, beside the bot's other updates: a few at once.
     */
    readonly answer: (input: {
      readonly token: BotToken;
      readonly row: BotRow;
      readonly account: AccountRow;
      readonly query: WidgetQuery;
      readonly received: Received;
    }) => Effect.Effect<void>;
  }
>()("@j3-bots/server/channels/telegram/widgets/Widgets/TelegramWidgets") {}

export const layer = Layer.effect(
  TelegramWidgets,
  Effect.gen(function* () {
    const api = yield* TelegramBotApi;
    const routines = yield* Routines;
    const botApps = yield* BotApps;
    const appData = yield* AppData;
    const bots = yield* BotStore;
    const entries = yield* Entries;
    const store = makeStore(yield* SqlClient.SqlClient);
    const operator = { _tag: "operator" } as const;
    const inFlight = yield* FiberMap.make<string>();
    const permits = yield* Semaphore.make(AT_ONCE);

    /** The routine, when it is still the bot's. */
    const ownRoutine = Effect.fn("TelegramWidgets.ownRoutine")(function* (
      botId: BotId,
      widget: Extract<TelegramWidget, { readonly _tag: "routine" }>,
    ) {
      return Option.fromUndefinedOr(
        (yield* routines.list(botId)).find((routine) => routine.id === widget.routineId),
      );
    });

    /** Whether the bot made the app and it is not archived. */
    const ownApp = Effect.fn("TelegramWidgets.ownApp")(function* (
      botId: BotId,
      widget: Extract<TelegramWidget, { readonly _tag: "app" }>,
    ) {
      const app = yield* botApps.find(widget.appId);
      return Option.isSome(app) && app.value.madeBy === botId && !app.value.archived;
    });

    /** The collection's records now, while the app is the bot's. */
    const recordsOf = Effect.fn("TelegramWidgets.recordsOf")(function* (
      botId: BotId,
      widget: Extract<TelegramWidget, { readonly _tag: "app" }>,
    ) {
      if (!(yield* ownApp(botId, widget))) return Option.none();
      const spec = Option.flatMapNullishOr(
        yield* botApps.state(widget.appId),
        (state) => state.manifest.collections[widget.collection],
      );
      if (Option.isNone(spec)) return Option.none();
      return yield* appData.snapshot(widget.appId, { collection: widget.collection }).pipe(
        Effect.map((snapshot) => Option.some(ordered(snapshot.records, spec.value.order))),
        Effect.catchTag("NotFound", () => Effect.succeedNone),
      );
    });

    /** A live widget's fields as they are now, or none once what it shows is not the bot's. */
    const liveFields = Effect.fn("TelegramWidgets.liveFields")(function* (
      botId: BotId,
      widget: Extract<TelegramWidget, { readonly _tag: "routine" | "app" }>,
      around: WidgetState,
      i18n: I18n,
    ) {
      if (widget._tag === "routine") {
        return Option.map(yield* ownRoutine(botId, widget), (routine) =>
          routineFields(routine, i18n),
        );
      }
      return Option.map(yield* recordsOf(botId, widget), (records) =>
        appFields(
          { name: widget.name, records, label: widget.label, check: widget.check, around },
          i18n,
        ),
      );
    });

    const colorsOf = (botId: BotId) =>
      bots
        .find(botId)
        .pipe(
          Effect.map((bot) =>
            botColors(
              Option.match(bot, { onNone: () => "", onSome: (b) => b.bot.profile.avatar.color }),
            ),
          ),
        );

    /** The widget's whole chat state now, or none once what it shows is not the bot's. */
    const stateOf = Effect.fn("TelegramWidgets.stateOf")(function* (
      botId: BotId,
      widget: TelegramWidget,
      i18n: I18n,
    ) {
      const envelope = envelopeOf(widget, yield* colorsOf(botId), i18n);
      const fields =
        widget._tag === "routine" || widget._tag === "app"
          ? yield* liveFields(botId, widget, envelope, i18n)
          : Option.some(staticFields(widget));
      return Option.filter(
        Option.map(fields, (each): WidgetState => ({ ...envelope, ...each })),
        fits,
      );
    });

    const send = Effect.fn("TelegramWidgets.send")(function* (input: {
      readonly token: BotToken;
      readonly chatId: number;
      readonly botId: BotId;
      readonly widget: TelegramWidget;
      readonly i18n: I18n;
      readonly silent: boolean;
    }) {
      const { token, chatId, widget, i18n, silent } = input;
      const quiet = silent ? { disable_notification: true } : {};
      const summary = Effect.suspend(() => {
        const text = fallbackOf(widget, i18n);
        return api.call(token, "sendMessage", {
          chat_id: chatId,
          ...quiet,
          text: text.text,
          entities: text.entities,
          link_preview_options: { is_disabled: true },
        });
      });
      const state = yield* stateOf(input.botId, widget, i18n);
      if (Option.isNone(state)) return yield* summary;
      return yield* api
        .call(token, "sendWidget", {
          chat_id: chatId,
          html: templateOf(widget._tag),
          chat_data: stateText(state.value),
          ...(isLive(widget._tag) ? { allow_queries: true } : {}),
          ...quiet,
        })
        .pipe(
          Effect.catchTag("TelegramApiFailed", (error) =>
            // Refused for what it is, or where it goes: its words go instead.
            // A block (`forbidden`) fails as any message does, so the outbox
            // sees it and holds the entry until the person unblocks the bot.
            error.reason === "bad-request" || error.reason === "too-big"
              ? Effect.logWarning("Telegram refused a widget; its summary is sent instead").pipe(
                  Effect.annotateLogs({ kind: widget._tag, reason: error.reason }),
                  Effect.andThen(summary),
                )
              : Effect.fail(error),
          ),
        );
    });

    /** The widget of the bot's message `messageId` in its Telegram conversation, if it has one. */
    const widgetOf = Effect.fn("TelegramWidgets.widgetOf")(function* (
      botId: BotId,
      messageId: number,
    ) {
      const mapped = yield* store.entryOfMessage(botId, messageId);
      if (Option.isNone(mapped)) return Option.none<TelegramWidget>();
      const found = yield* entries.find(mapped.value.entry_id);
      if (Option.isNone(found)) return Option.none<TelegramWidget>();
      const { target, entry } = found.value;
      if (
        target._tag !== "telegram" ||
        target.botId !== botId ||
        entry._tag !== "message" ||
        entry.author._tag !== "bot" ||
        entry.author.botId !== botId ||
        entry.widget === undefined
      ) {
        return Option.none<TelegramWidget>();
      }
      // The message the widget is, not another part of the same entry: the
      // widget is always an entry's last part (`partsOf`).
      const sent = yield* store.messagesOfEntry(mapped.value.entry_id);
      const last = Math.max(...sent.map((each) => each.part));
      return mapped.value.part === last ? Option.some(entry.widget) : Option.none<TelegramWidget>();
    });

    const refusalOf = (error: CommandError): Refusal =>
      error._tag === "NotFound" ? "gone" : "err";

    /** Does `action` on `widget` for the bot, and reads what the widget shows after it. */
    const act = Effect.fn("TelegramWidgets.act")(function* (
      botId: BotId,
      widget: Extract<TelegramWidget, { readonly _tag: "routine" | "app" }>,
      action: Action,
      commandId: CommandId,
      i18n: I18n,
    ): Effect.fn.Return<Done | Refusal> {
      const fresh = Effect.fn("TelegramWidgets.fresh")(function* (
        changed: boolean,
        extra: WidgetState = {},
      ) {
        const envelope = envelopeOf(widget, yield* colorsOf(botId), i18n);
        const fields = yield* liveFields(botId, widget, envelope, i18n);
        return Option.match(fields, {
          onNone: (): Done | Refusal => "gone",
          onSome: (each): Done => ({ answer: { ...each, ...extra }, changed }),
        });
      });
      if (action._tag === "state") return yield* fresh(false);
      if (widget._tag === "routine") {
        if (Option.isNone(yield* ownRoutine(botId, widget))) return "gone";
        if (action._tag === "run") {
          const ran = yield* routines.run({ commandId, routineId: widget.routineId }).pipe(
            Effect.as(null),
            Effect.catch((error) => Effect.succeed(refusalOf(error))),
          );
          return ran ?? (yield* fresh(false, { m: i18n.t("telegram.widget.started") }));
        }
        if (action._tag !== "enable") return "no";
        const updated = yield* routines
          .update({
            commandId,
            routineId: widget.routineId,
            changes: { enabled: action.enabled },
            author: operator,
          })
          .pipe(
            Effect.as(null),
            Effect.catch((error) => Effect.succeed(refusalOf(error))),
          );
        return updated ?? (yield* fresh(true));
      }
      if (action._tag !== "check") return "no";
      const records = yield* recordsOf(botId, widget);
      if (Option.isNone(records)) return "gone";
      // Only a record of the widget's collection, and only its check field.
      if (!records.value.some((record) => record.id === action.recordId)) return "gone";
      const written = yield* appData
        .write({
          commandId,
          appId: widget.appId,
          version: null,
          author: operator,
          ops: [{ op: "patch", id: action.recordId, fields: { [widget.check]: action.checked } }],
        })
        .pipe(Effect.catch((error) => Effect.succeed(refusalOf(error))));
      if (typeof written === "string") return written;
      if (written._tag === "refused") return "err";
      return yield* fresh(true);
    });

    /** Writes the widget's chat state as it is now, which every copy of the chat then shows. */
    const rewrite = Effect.fn("TelegramWidgets.rewrite")(function* (
      token: BotToken,
      botId: BotId,
      chatId: number,
      messageId: number,
      widget: TelegramWidget,
      i18n: I18n,
    ) {
      const state = yield* stateOf(botId, widget, i18n);
      if (Option.isNone(state)) return;
      yield* api
        .call(token, "editMessageWidgetData", {
          chat_id: chatId,
          message_id: messageId,
          chat_data: stateText(state.value),
        })
        .pipe(
          Effect.catchTag("TelegramApiFailed", (error) =>
            error.reason === "not-modified"
              ? Effect.void
              : Effect.logWarning("Telegram refused a widget's new state").pipe(
                  Effect.annotateLogs({ reason: error.reason }),
                ),
          ),
        );
    });

    const work = Effect.fn("TelegramWidgets.work")(function* (input: {
      readonly token: BotToken;
      readonly row: BotRow;
      readonly account: AccountRow;
      readonly query: WidgetQuery;
      readonly received: Received;
    }) {
      const { token, row, account, query, received } = input;
      const i18n = createI18n(account.language);
      const reply = (state: WidgetState) =>
        api
          .call(token, "answerWidgetQuery", {
            widget_query_id: query.id,
            data: stateText(fits(state) ? state : { x: "err" }),
          })
          .pipe(
            Effect.catchTag("TelegramApiFailed", (error) =>
              // A late batch's queries may be past their 15 s: Telegram refusing them is expected.
              (received.late
                ? Effect.logDebug("Telegram refused the answer to a late widget's query")
                : Effect.logWarning("Telegram refused the answer to a widget's query")
              ).pipe(Effect.annotateLogs({ reason: error.reason })),
            ),
          );
      const refuse = (refusal: Refusal) => reply({ x: refusal });
      // Only the linked account, in its private chat with the bot, on a message of the bot's.
      const messageId = query.message_id;
      if (
        query.from.id !== account.telegram_id ||
        query.chat?.type !== "private" ||
        query.chat.id !== account.telegram_id ||
        messageId === undefined
      ) {
        return yield* refuse("no");
      }
      const widget = yield* widgetOf(row.bot_id, messageId);
      if (Option.isNone(widget)) return yield* refuse("no");
      const action = actionOf(widget.value, query.data);
      const live = widget.value;
      if (action === null || (live._tag !== "routine" && live._tag !== "app")) {
        return yield* refuse("no");
      }
      // A tap that may be older than Telegram lets it be answered is not done
      // hours later: the person taps again if they still want it.
      if (received.late && action._tag !== "state") return yield* refuse("late");
      const now = DateTime.toEpochMillis(yield* DateTime.now);
      const left = Duration.toMillis(WORK_WITHIN) - (now - received.at);
      if (left <= 0) return yield* refuse("err");
      const commandId = CommandId.make(`tgw:${row.telegram_id}:${query.id}`);
      const acting = yield* Effect.forkChild(act(row.bot_id, live, action, commandId, i18n));
      const done = yield* Fiber.join(acting).pipe(Effect.timeoutOption(Duration.millis(left)));
      if (Option.isNone(done)) {
        // Too slow to answer, but what it changed is shown once it has.
        yield* refuse("err");
        const after = yield* Fiber.join(acting);
        if (typeof after !== "string" && after.changed) {
          yield* rewrite(token, row.bot_id, account.telegram_id, messageId, live, i18n);
        }
        return;
      }
      if (typeof done.value === "string") return yield* refuse(done.value);
      yield* reply(done.value.answer);
      // Every copy of the chat shows what changed, not only the one that asked.
      if (done.value.changed) {
        yield* rewrite(token, row.bot_id, account.telegram_id, messageId, live, i18n);
      }
    });

    const answer = (input: {
      readonly token: BotToken;
      readonly row: BotRow;
      readonly account: AccountRow;
      readonly query: WidgetQuery;
      readonly received: Received;
    }) =>
      FiberMap.run(inFlight, `${input.row.bot_id}:${input.query.id}`, { onlyIfMissing: true })(
        permits.withPermits(1)(work(input)),
      ).pipe(Effect.asVoid);

    return { send, answer };
  }),
);
