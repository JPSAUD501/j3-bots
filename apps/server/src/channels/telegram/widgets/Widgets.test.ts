// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import type { FakeMessage, FakeQueryPlace, FakeUser } from "@j3-bots/channel-telegram/testing";
import { type BotAppId, type BotId, type Entry, EntryOrder } from "@j3-bots/contracts";
import { TestEngineControl } from "@j3-bots/engine-t3/testing";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { AppData } from "../../../apps/AppData.ts";
import { BotApps } from "../../../apps/BotApps.ts";
import { BotStore } from "../../../bots/BotStore.ts";
import { Entries } from "../../../entries/Entries.ts";
import { Routines } from "../../../routines/Routines.ts";
import * as TestDomain from "../../../testing/domain.ts";
import { TestBotApi } from "../../../testing/telegram.ts";
import { onTelegram, person } from "../../../testing/telegramAccount.ts";
import {
  command,
  createBot,
  engineSession,
  eventually,
  nextTurn,
  sendToBot,
} from "../../../testing/turns.ts";
import { BotTools } from "../../../tools/BotTools.ts";
import type { ToolCallResponse } from "../../../tools/protocol.ts";
import { botColors } from "./state.ts";
import { templateOf } from "./templates.ts";

// Widgets in a bot's Telegram conversation (decision 0137), against the fake
// Bot API: the bot sends one with `say`, and the person's widget asks the
// server, which answers only them, and only for what the widget does on the
// bot's own routine or app.

const stranger: FakeUser = { id: 999_002, is_bot: false, first_name: "Someone" };

const operator = { _tag: "operator" } as const;

const SHOPPING = {
  format: 1,
  name: "Shopping",
  icon: "shopping-basket",
  collections: {
    items: {
      fields: { name: { type: "text", required: true }, done: { type: "boolean" } },
      order: { field: "name", direction: "asc" },
    },
    notes: { fields: { text: { type: "text" }, done: { type: "boolean" } } },
  },
};

let calls = 0;

/** The bot's calls, in order, in the turn `woke` starts: what each answered. */
const inTurn = <E, R>(
  botId: BotId,
  woke: Effect.Effect<unknown, E, R>,
  each: ReadonlyArray<{ readonly tool: string; readonly input: Schema.Json }>,
) =>
  Effect.gen(function* () {
    const sessionId = yield* engineSession(botId);
    yield* woke;
    const turnId = yield* nextTurn(botId);
    const replies: Array<ToolCallResponse> = [];
    for (const { tool, input } of each) {
      yield* (yield* TestEngineControl).toolCall({
        sessionId,
        turnId,
        tool,
        input,
        recorded: "now",
      });
      replies.push(
        yield* (yield* BotTools).call({
          requestId: `widget-${++calls}`,
          sessionId,
          tool,
          arguments: input,
        }),
      );
    }
    return replies;
  });

const refusal = (reply: ToolCallResponse | undefined) =>
  reply?._tag === "refused" ? reply.message : "";

/** Puts the shopping app in the bot's workspace, for its `publish_app`. */
const shoppingFolder = (botId: BotId) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const stored = yield* (yield* BotStore).find(botId);
    const folder = path.join(Option.getOrThrow(stored).workspacePath, "apps", "shopping");
    yield* fs.makeDirectory(folder, { recursive: true });
    yield* fs.writeFileString(path.join(folder, "app.json"), JSON.stringify(SHOPPING));
    yield* fs.writeFileString(path.join(folder, "index.html"), "<!doctype html><ul></ul>");
  });

const appOf = (botId: BotId) =>
  Effect.gen(function* () {
    const { apps } = yield* (yield* BotApps).library;
    return apps.find((app) => app.madeBy === botId)?.id ?? assert.fail("no app was published");
  });

/** The bot writes records into its app: their ids, in order. */
const recordsIn = (
  botId: BotId,
  appId: BotAppId,
  records: ReadonlyArray<{ readonly collection: string; readonly fields: Record<string, string> }>,
) =>
  Effect.gen(function* () {
    const written = yield* (yield* AppData).write({
      commandId: command(),
      appId,
      version: null,
      author: { _tag: "bot", botId },
      ops: records.map((record) => ({ op: "create" as const, ...record })),
    });
    if (written._tag !== "applied") return assert.fail("the records were refused");
    return written.records.map((record) => record.id);
  });

const routineFor = (botId: BotId, name: string) =>
  Effect.gen(function* () {
    return yield* (yield* Routines).create({
      commandId: command(),
      botId,
      draft: {
        name,
        instruction: "Send me the shopping list.",
        trigger: { _tag: "schedule", cron: "0 18 * * 5", timeZone: "UTC" },
      },
      author: operator,
    });
  });

/** The `nth` widget the bot sent in its Telegram chat, once it is there. */
const widgetMessage = (token: string, nth = 1) =>
  Effect.gen(function* () {
    const fake = yield* TestBotApi;
    return yield* eventually(
      Effect.sync(() =>
        Option.fromUndefinedOr(
          fake.messages(token).filter((message) => message.kind === "widget")[nth - 1],
        ),
      ),
    );
  });

const State = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown));
const decodeState = Schema.decodeUnknownSync(State);

const stateOf = (message: FakeMessage) => decodeState(message.chatData ?? "");

/**
 * The widget's chat state once it holds `fields`: the server writes it after
 * it answers the tap that changed it.
 */
const stateComes = (message: FakeMessage, fields: Readonly<Record<string, unknown>>) =>
  eventually(
    Effect.sync(() => {
      const state = stateOf(message);
      return Object.entries(fields).every(
        ([field, value]) => JSON.stringify(state[field]) === JSON.stringify(value),
      )
        ? Option.some(state)
        : Option.none();
    }),
  );

/** What the server answered the widget's query `queryId`, once it has. */
const answerTo = (queryId: string) =>
  Effect.gen(function* () {
    const fake = yield* TestBotApi;
    return yield* eventually(
      Effect.sync(() =>
        Option.map(Option.fromUndefinedOr(fake.widgetAnswers().get(queryId)), (data) =>
          decodeState(data ?? "{}"),
        ),
      ),
    );
  });

/** The person's widget asks `data`, and the server's answer. */
const asks = (
  token: string,
  from: FakeUser,
  message: FakeMessage,
  data: string,
  where?: FakeQueryPlace,
) =>
  Effect.gen(function* () {
    const fake = yield* TestBotApi;
    return yield* answerTo(fake.widgetQuery(token, from, message.message_id, data, where));
  });

/** The bot's Telegram conversation, oldest first. */
const telegramEntries = (botId: BotId) =>
  Effect.gen(function* () {
    const page = yield* (yield* Entries).history({
      target: { _tag: "telegram", botId },
      before: EntryOrder.make(Number.MAX_SAFE_INTEGER),
      limit: 500,
    });
    return page.entries;
  });

it.effect("sends a chart as a widget of its own beside the bot's words, in the bot's colors", () =>
  Effect.gen(function* () {
    const { fake, bot, token } = yield* onTelegram;
    const widget = {
      template: "chart",
      title: "Spending",
      unit: "R$",
      bars: [
        { label: "Mon", value: 12 },
        { label: "Tue", value: 30 },
      ],
    };
    yield* inTurn(
      bot.id,
      Effect.sync(() => fake.sendText(token, person, "How did we do?")),
      [{ tool: "say", input: { text: "This week's spending.", widget, done: true } }],
    );
    const sent = yield* widgetMessage(token);
    assert.strictEqual(sent.html, templateOf("chart"));
    assert.isFalse(sent.allowQueries);
    assert.deepStrictEqual(stateOf(sent), {
      c: botColors(bot.profile.avatar.color),
      t: "Spending",
      u: "R$",
      b: [
        ["Mon", 12],
        ["Tue", 30],
      ],
    });
    assert.isTrue(fake.messages(token).some((message) => message.text === "This week's spending."));
    const said = (yield* telegramEntries(bot.id)).find(
      (entry): entry is Extract<Entry, { readonly _tag: "message" }> =>
        entry._tag === "message" && entry.author._tag === "bot",
    );
    assert.deepStrictEqual(said?.widget, {
      _tag: "chart",
      title: "Spending",
      unit: "R$",
      bars: widget.bars,
    });
  }).pipe(Effect.provide(TestDomain.layerWithTelegram)),
);

it.effect("sends the widget's words instead when Telegram refuses the widget", () =>
  Effect.gen(function* () {
    const { fake, bot, token } = yield* onTelegram;
    fake.refuseNext("sendWidget", {
      code: 400,
      description: "Bad Request: INPUT_MEDIA_WIDGET_TOO_LARGE",
    });
    const widget = { template: "scoreboard", title: "Truco", rows: [{ name: "Us", score: 9 }] };
    yield* inTurn(
      bot.id,
      Effect.sync(() => fake.sendText(token, person, "Score?")),
      [{ tool: "say", input: { text: "Close game.", widget, done: true } }],
    );
    yield* eventually(
      Effect.sync(() =>
        Option.fromUndefinedOr(
          fake.messages(token).find((message) => message.text === "Truco\nUs: 9"),
        ),
      ),
    );
    assert.isFalse(fake.messages(token).some((message) => message.kind === "widget"));
  }).pipe(Effect.provide(TestDomain.layerWithTelegram)),
);

it.effect(
  "pauses, resumes and runs the bot's routine from its widget for the linked account, and writes what changed",
  () =>
    Effect.gen(function* () {
      const { fake, bot, token } = yield* onTelegram;
      const routines = yield* Routines;
      const routine = yield* routineFor(bot.id, "Weekly list");
      yield* inTurn(
        bot.id,
        Effect.sync(() => fake.sendText(token, person, "Show it")),
        [
          {
            tool: "say",
            input: {
              text: "Here.",
              widget: { template: "routine", routine: routine.id },
              done: true,
            },
          },
        ],
      );
      const sent = yield* widgetMessage(token);
      assert.isTrue(sent.allowQueries);
      assert.include(stateOf(sent), { n: "Weekly list", on: true });

      assert.include(yield* asks(token, person, sent, "pause"), { on: false });
      const paused = (yield* routines.list(bot.id)).find((each) => each.id === routine.id);
      assert.isFalse(paused?.enabled);
      yield* stateComes(sent, { on: false });

      assert.include(yield* asks(token, person, sent, "resume"), { on: true });
      yield* stateComes(sent, { on: true });

      const edits = fake.calls().filter((call) => call.method === "editMessageWidgetData").length;
      assert.include(yield* asks(token, person, sent, "s"), { n: "Weekly list", on: true });
      assert.strictEqual(
        fake.calls().filter((call) => call.method === "editMessageWidgetData").length,
        edits,
      );

      const ran = yield* asks(token, person, sent, "run");
      assert.isString(ran["m"]);
      yield* eventually(
        routines
          .runs({ routineId: routine.id, before: null, limit: 5 })
          .pipe(Effect.map(({ runs }) => (runs.length > 0 ? Option.some(runs) : Option.none()))),
      );
    }).pipe(Effect.provide(TestDomain.layerWithTelegram)),
);

it.effect("refuses a widget's query from anyone else, and what the widget does not do", () =>
  Effect.gen(function* () {
    const { fake, bot, token } = yield* onTelegram;
    const routines = yield* Routines;
    const routine = yield* routineFor(bot.id, "Weekly list");
    const chart = { template: "chart", title: "Spending", bars: [{ label: "Mon", value: 1 }] };
    yield* inTurn(
      bot.id,
      Effect.sync(() => fake.sendText(token, person, "Show both")),
      [
        {
          tool: "say",
          input: { text: "The routine.", widget: { template: "routine", routine: routine.id } },
        },
        { tool: "say", input: { text: "The chart.", widget: chart, done: true } },
      ],
    );
    const card = yield* widgetMessage(token);
    const drawn = yield* widgetMessage(token, 2);
    const words =
      fake.messages(token).find((message) => message.text === "The routine.") ??
      assert.fail("the words were not sent");

    assert.deepStrictEqual(yield* asks(token, stranger, card, "pause"), { x: "no" });
    assert.deepStrictEqual(yield* asks(token, person, card, "c1:rec_000000000000"), { x: "no" });
    assert.deepStrictEqual(yield* asks(token, person, card, "delete"), { x: "no" });
    assert.deepStrictEqual(yield* asks(token, person, drawn, "s"), { x: "no" });
    assert.deepStrictEqual(yield* asks(token, person, words, "pause"), { x: "no" });
    // The person, but from a group, from another private chat (a forwarded
    // widget), or with no chat or no message to find the widget by.
    for (const where of [
      { chat: { id: -100_123, type: "supergroup" } },
      { chat: { id: stranger.id, type: "private" } },
      { chat: null },
      { withoutMessage: true },
    ]) {
      assert.deepStrictEqual(
        yield* asks(token, person, card, "pause", where),
        { x: "no" },
        JSON.stringify(where),
      );
    }
    const kept = (yield* routines.list(bot.id)).find((each) => each.id === routine.id);
    assert.isTrue(kept?.enabled);
    assert.isFalse(fake.calls().some((call) => call.method === "editMessageWidgetData"));
  }).pipe(Effect.provide(TestDomain.layerWithTelegram)),
);

it.effect(
  "does not act on a tap that may have waited past Telegram's 15 s while nothing was read",
  () =>
    Effect.gen(function* () {
      const { fake, bot, token } = yield* onTelegram;
      const routines = yield* Routines;
      const routine = yield* routineFor(bot.id, "Weekly list");
      yield* inTurn(
        bot.id,
        Effect.sync(() => fake.sendText(token, person, "Show it")),
        [
          {
            tool: "say",
            input: {
              text: "Here.",
              widget: { template: "routine", routine: routine.id },
              done: true,
            },
          },
        ],
      );
      const card = yield* widgetMessage(token);
      // Right after this answer, Telegram asks the bot to wait 20 s before
      // reading again: the Pause tapped meanwhile may be past its 15 s.
      fake.refuseNext("getUpdates", {
        code: 429,
        description: "Too Many Requests: retry after 20",
        retryAfter: 20,
        token,
      });
      assert.include(yield* asks(token, person, card, "s"), { on: true });
      const tapped = fake.widgetQuery(token, person, card.message_id, "pause");
      const answered = yield* eventually(
        TestClock.adjust("20 seconds").pipe(
          Effect.andThen(
            Effect.sync(() => Option.fromUndefinedOr(fake.widgetAnswers().get(tapped))),
          ),
        ),
      );
      assert.strictEqual(answered, JSON.stringify({ x: "late" }));
      const kept = (yield* routines.list(bot.id)).find((each) => each.id === routine.id);
      assert.isTrue(kept?.enabled);
      // Read again as it comes, the next tap is done.
      assert.include(yield* asks(token, person, card, "pause"), { on: false });
    }).pipe(Effect.provide(TestDomain.layerWithTelegram)),
);

it.effect(
  "checks a record of the bot's own app from its widget, only in the widget's collection",
  () =>
    Effect.gen(function* () {
      const { fake, bot, token } = yield* onTelegram;
      yield* shoppingFolder(bot.id);
      yield* inTurn(
        bot.id,
        Effect.sync(() => fake.sendText(token, person, "A list, please")),
        [{ tool: "publish_app", input: { slug: "shopping" } }],
      );
      const appId = yield* appOf(bot.id);
      const [milk, eggs, note] = yield* recordsIn(bot.id, appId, [
        { collection: "items", fields: { name: "Milk" } },
        { collection: "items", fields: { name: "Eggs" } },
        { collection: "notes", fields: { text: "Cash only" } },
      ]);
      const widget = {
        template: "app",
        app: appId,
        collection: "items",
        label_field: "name",
        check_field: "done",
      };
      yield* inTurn(
        bot.id,
        Effect.sync(() => fake.sendText(token, person, "Show it")),
        [{ tool: "say", input: { text: "Your list.", widget, done: true } }],
      );
      const sent = yield* widgetMessage(token);
      assert.include(stateOf(sent), {
        n: "Shopping",
        s: "2 items · 0 done",
      });
      // In the order the app lists them: by name.
      assert.deepStrictEqual(stateOf(sent)["k"], [
        [eggs, "Eggs", false],
        [milk, "Milk", false],
      ]);

      const checked = yield* asks(token, person, sent, `c1:${milk}`);
      assert.deepStrictEqual(checked["k"], [
        [eggs, "Eggs", false],
        [milk, "Milk", true],
      ]);
      yield* stateComes(sent, { s: "2 items · 1 done" });

      assert.deepStrictEqual(yield* asks(token, person, sent, `c1:${note}`), { x: "gone" });
      const { records } = yield* (yield* AppData).snapshot(appId, { collection: "notes" });
      assert.notProperty(records[0]?.fields, "done");
    }).pipe(Effect.provide(TestDomain.layerWithTelegram)),
);

it.effect("answers that a widget's routine or app is gone once it is no longer the bot's", () =>
  Effect.gen(function* () {
    const { fake, bot, token } = yield* onTelegram;
    const routine = yield* routineFor(bot.id, "Weekly list");
    yield* shoppingFolder(bot.id);
    yield* inTurn(
      bot.id,
      Effect.sync(() => fake.sendText(token, person, "A list, please")),
      [{ tool: "publish_app", input: { slug: "shopping" } }],
    );
    const appId = yield* appOf(bot.id);
    const [milk = assert.fail("no record")] = yield* recordsIn(bot.id, appId, [
      { collection: "items", fields: { name: "Milk" } },
    ]);
    const app = {
      template: "app",
      app: appId,
      collection: "items",
      label_field: "name",
      check_field: "done",
    };
    yield* inTurn(
      bot.id,
      Effect.sync(() => fake.sendText(token, person, "Show both")),
      [
        {
          tool: "say",
          input: { text: "Routine.", widget: { template: "routine", routine: routine.id } },
        },
        { tool: "say", input: { text: "List.", widget: app, done: true } },
      ],
    );
    const card = yield* widgetMessage(token);
    const list = yield* widgetMessage(token, 2);

    yield* (yield* Routines).remove({
      commandId: command(),
      routineId: routine.id,
      author: operator,
    });
    for (const data of ["s", "run", "pause", "resume"]) {
      assert.deepStrictEqual(yield* asks(token, person, card, data), { x: "gone" }, data);
    }
    yield* (yield* BotApps).update({ commandId: command(), appId, archived: true });
    for (const data of ["s", `c1:${milk}`]) {
      assert.deepStrictEqual(yield* asks(token, person, list, data), { x: "gone" }, data);
    }
  }).pipe(Effect.provide(TestDomain.layerWithTelegram)),
);

it.effect(
  "refuses at `say` a widget of another bot's routine or app, and data past Telegram's 1,024 bytes",
  () =>
    Effect.gen(function* () {
      const { fake, bot, token } = yield* onTelegram;
      const otto = yield* createBot("Otto");
      const ottos = yield* routineFor(otto.id, "Otto's list");
      yield* shoppingFolder(otto.id);
      yield* inTurn(otto.id, sendToBot(otto.id, "A list, please"), [
        { tool: "publish_app", input: { slug: "shopping" } },
      ]);
      const ottosApp = yield* appOf(otto.id);
      const crowded = {
        template: "chart",
        // Three bytes each in UTF-8, one character to the title's limits.
        title: "あ".repeat(80),
        bars: Array.from({ length: 12 }, () => ({ label: "あ".repeat(16), value: 123456789.125 })),
      };
      const replies = yield* inTurn(
        bot.id,
        Effect.sync(() => fake.sendText(token, person, "Go")),
        [
          {
            tool: "say",
            input: { text: "Otto's.", widget: { template: "routine", routine: ottos.id } },
          },
          {
            tool: "say",
            input: {
              text: "Otto's app.",
              widget: {
                template: "app",
                app: ottosApp,
                collection: "items",
                label_field: "name",
                check_field: "done",
              },
            },
          },
          { tool: "say", input: { text: "Crowded.", widget: crowded } },
        ],
      );
      for (const reply of replies) assert.include(refusal(reply), "Nothing was sent");
      assert.include(refusal(replies[2]), "1024");
      assert.isFalse(fake.messages(token).some((message) => message.kind === "widget"));
    }).pipe(Effect.provide(TestDomain.layerWithTelegram)),
);

it.effect("refuses a widget in a turn that speaks outside Telegram", () =>
  Effect.gen(function* () {
    const bot = yield* createBot("Lia");
    const chart = { template: "chart", title: "Spending", bars: [{ label: "Mon", value: 1 }] };
    const [reply] = yield* inTurn(bot.id, sendToBot(bot.id, "How did we do?"), [
      { tool: "say", input: { text: "Spending.", widget: chart, done: true } },
    ]);
    assert.include(refusal(reply), "only in your Telegram conversation");
  }).pipe(Effect.provide(TestDomain.layer)),
);
