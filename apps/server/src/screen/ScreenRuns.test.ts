// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import {
  type BotId,
  DeviceId,
  type ProviderId,
  SCREEN_CLOSE_CODES,
  SCREEN_LINK_PROTOCOL_VERSION,
  ScreenClientFrame,
  type ScreenCommandId,
  ScreenHeardId,
  ScreenListenId,
  type ScreenMoment,
  type ScreenOutcome,
  type ScreenPicture,
  ScreenReplyId,
  ScreenRequestId,
  type ScreenSaid,
  type ScreenServerFrame,
  type ScreenWish,
  type SettingsChange,
} from "@j3-bots/contracts";
import { TestEngineControl } from "@j3-bots/engine-t3/testing";
import {
  SCREEN_JUDGE_INSTRUCTIONS,
  SCREEN_JUDGE_READY,
  SCREEN_NAMES_INSTRUCTIONS,
} from "@j3-bots/prompts";
import { type ScreenEars, ScreenModelFailed } from "@j3-bots/screen-models";
import { type ScriptedReply, scriptedScreenModel } from "@j3-bots/screen-models/testing";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { Bots } from "../bots/Bots.ts";
import { BotStore } from "../bots/BotStore.ts";
import * as Domain from "../domain.ts";
import { Entries } from "../entries/Entries.ts";
import { SettingsService } from "../settings/SettingsService.ts";
import * as TestDomain from "../testing/domain.ts";
import { BotTools } from "../tools/BotTools.ts";
import { TestScreenModels } from "../testing/screenModels.ts";
import { command, createBot, engineSession, nextTurn, sendToBot } from "../testing/turns.ts";
import { RunningWork } from "../turns/RunningWork.ts";
import { Stops } from "../turns/Stops.ts";
import { ScreenSteps } from "./ScreenRecords.ts";
import { ScreenRuns } from "./ScreenRuns.ts";

const encode = Schema.encodeSync(Schema.fromJsonString(ScreenClientFrame));

const CLAUDE = TestDomain.DEFAULT_MODEL.providerId;
const CODEX = TestDomain.OTHER_PROVIDER_MODEL.providerId;

const picture: ScreenPicture = {
  width: 1280,
  height: 720,
  jpeg: new Uint8Array([1, 2, 3]),
  own: null,
  bar: null,
};

const nth = (at: number) => ScreenListenId.make(at);
const DONE: ScreenOutcome = { _tag: "done" };

type Told = Exclude<ScreenServerFrame, { readonly type: "pong" }>;
type Heard<T extends Told["type"]> = Extract<Told, { readonly type: T }>;

/** The desktop app as a test plays it, on one link of the device `device`. */
const openLink = Effect.fn("test.openLink")(function* (device = "dev_1") {
  const runs = yield* ScreenRuns;
  const up = yield* Queue.unbounded<string>();
  const down = yield* Queue.unbounded<ScreenServerFrame>();
  const closed = yield* Queue.unbounded<number>();
  const serving = yield* Effect.forkScoped(
    runs.serve(DeviceId.make(device), {
      send: (frame) => Effect.asVoid(Queue.offer(down, frame)),
      close: (code) => Effect.asVoid(Queue.offer(closed, code)),
      incoming: Stream.fromQueue(up),
    }),
  );
  const say = (frame: ScreenClientFrame) => Effect.asVoid(Queue.offer(up, encode(frame)));
  /** The next frame of `type`, those before it passed over but a failure nobody waits for. */
  const next = Effect.fn("test.next")(function* <T extends Told["type"]>(type: T) {
    while (true) {
      const frame = yield* Queue.take(down);
      if (frame.type === type) return frame as Heard<T>;
      if (frame.type === "failed") return yield* Effect.die(`Failed: ${frame.reason}`);
    }
  });
  /** The commands of the reply that comes, up to its end. */
  const reply = Effect.gen(function* () {
    const { reply: id } = yield* next("reply");
    const commands: Array<{ readonly id: ScreenCommandId; readonly tag: string }> = [];
    while (true) {
      const frame = yield* Queue.take(down);
      if (frame.type === "command") commands.push({ id: frame.id, tag: frame.command._tag });
      else if (frame.type === "reply-end") return { id, commands, next: frame.next };
      else if (frame.type === "failed") return yield* Effect.die(`Failed: ${frame.reason}`);
    }
  });
  const looked = (
    answer: {
      readonly id: ScreenReplyId;
      readonly commands: ReadonlyArray<{ readonly id: ScreenCommandId }>;
    },
    look: {
      readonly outcome?: ScreenOutcome;
      readonly said?: ScreenSaid;
      readonly picture?: null;
      readonly drawn?: boolean;
    } = {},
  ) =>
    say({
      type: "looked",
      reply: answer.id,
      outcomes: answer.commands.map(({ id }) => ({ id, outcome: look.outcome ?? DONE })),
      person: false,
      said: look.said ?? null,
      picture: look.picture === undefined ? picture : null,
      pointer: null,
      drawn: look.drawn ?? false,
    });
  let requests = 0;
  const ask = (wish: ScreenWish, seen: ScreenPicture | null) =>
    say({
      type: "request",
      id: ScreenRequestId.make(`ask-${++requests}`),
      wish,
      pressed: null,
      outcomes: [],
      picture: seen,
      pointer: null,
      drawn: false,
    });
  const request = ({ text }: { readonly text: string }, seen: ScreenPicture | null = picture) =>
    ask({ _tag: "written", text, offer: null }, seen);
  const speak = (text: string, over: boolean) =>
    ask({ _tag: "said", text, over, since: null }, picture);
  return { say, next, reply, looked, ask, request, speak, closed, serving };
});

/** A bot on the screen of a linked app, on accounts that answer as scripted. */
const onScreen = Effect.fn("test.onScreen")(function* (
  scripts: ReadonlyArray<{
    readonly account: ProviderId;
    readonly hears?: boolean;
    readonly ears?: ScreenEars;
    readonly replies: ReadonlyArray<ScriptedReply>;
    /** What it names on a picture, beside its replies, and what it says that what the person said means. */
    readonly names?: string;
    readonly judges?: (asked: string) => string;
  }>,
) {
  const models = yield* TestScreenModels;
  const scripted = scripts.map(
    ({ account, hears = false, ears, replies, names = "", judges = () => "wait" }) => ({
      account,
      model: scriptedScreenModel({
        hears,
        replies,
        beside: (instructions) => {
          if (instructions === SCREEN_JUDGE_INSTRUCTIONS) return ({ text }) => judges(text);
          return instructions === SCREEN_NAMES_INSTRUCTIONS ? () => names : null;
        },
        ...(ears !== undefined && { ears }),
      }),
    }),
  );
  for (const { account, model } of scripted) yield* models.set(account, model.model);
  const bot = yield* createBot("Ana");
  const link = yield* openLink();
  yield* link.say({
    type: "hello",
    protocol: SCREEN_LINK_PROTOCOL_VERSION,
    botId: bot.id,
    system: "linux",
    agreed: true,
    acts: true,
    draws: true,
  });
  const ready = yield* link.next("ready");
  return { bot, link, ready, models: scripted.map(({ model }) => model) };
});

const says = (...lines: ReadonlyArray<string>): ScriptedReply => ({ pieces: [lines.join("\n")] });

/** The times on the screen in the bot's conversation, oldest first. */
const runsOf = Effect.fn("test.runsOf")(function* (botId: BotId) {
  const entries = yield* (yield* Entries).latest({ _tag: "conversation", botId }, 50);
  return entries.flatMap((entry) => (entry._tag === "screen-run" ? [entry] : []));
});

const decodeSteps = Schema.decodeUnknownEffect(ScreenSteps);

/** What was asked of the bot on the screen and what it did, oldest first. */
const kept = Effect.fn("test.kept")(function* (botId: BotId) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ asked: string; steps_json: string; ended: string | null }>`
    SELECT asked, steps_json, ended
    FROM screen_requests JOIN entries ON entries.id = entry_id
    WHERE conversation_bot_id = ${botId} ORDER BY screen_requests.seq
  `;
  return yield* Effect.forEach(rows, ({ asked, steps_json, ended }) =>
    Effect.map(decodeSteps(steps_json), (steps) => ({ asked, steps, ended })),
  );
});

/** Waits for the last thing asked of the bot on the screen to have ended. */
const ended = Effect.fn("test.ended")(function* (botId: BotId) {
  while (true) {
    const last = (yield* kept(botId)).at(-1);
    if (last !== undefined && last.ended !== null) return last;
    yield* Effect.yieldNow;
  }
});

const inDomain = <A, E>(
  test: Effect.Effect<A, E, Layer.Success<typeof TestDomain.layer> | Scope.Scope>,
) => test.pipe(Effect.provide(TestDomain.layer));

it.effect(
  "sends each command as its line ends, looks again, and keeps what was said and done",
  () =>
    inDomain(
      Effect.gen(function* () {
        const { bot, link, models } = yield* onScreen([
          {
            account: CLAUDE,
            replies: [
              { pieces: ["doing : Opening it\ncli", "ck 10,20 : Invoice\n"] },
              says("done : It is due on Friday."),
            ],
          },
        ]);
        yield* link.request({ text: "When is the invoice due?" });
        const first = yield* link.reply;
        assert.deepStrictEqual(
          [first.commands.map(({ tag }) => tag), first.next],
          [["doing", "click"], "look"],
        );
        yield* link.looked(first);
        const second = yield* link.reply;
        assert.deepStrictEqual(
          [second.commands.map(({ tag }) => tag), second.next],
          [["done"], "nothing"],
        );

        const [model] = models;
        assert.include(model?.turns[0]?.text, "When is the invoice due?");
        assert.include(model?.turns[1]?.text, "Every command ran.");
        assert.deepStrictEqual(yield* ended(bot.id), {
          asked: "When is the invoice due?",
          steps: [
            { _tag: "did", text: "Opening it" },
            { _tag: "said", text: "It is due on Friday." },
          ],
          ended: "done",
        });
      }),
    ),
);

it.effect("does what it offered with what it noted for it, and asks before what matters", () =>
  inDomain(
    Effect.gen(function* () {
      const { bot, link, models } = yield* onScreen([
        { account: CLAUDE, replies: [says("done : It is out.")] },
      ]);
      const offer = yield* (yield* Entries).append({
        target: { _tag: "conversation", botId: bot.id },
        entry: {
          _tag: "message",
          author: { _tag: "bot", botId: bot.id },
          text: "Shall I export them there?",
          attachments: [],
          mentions: { _tag: "bots", ids: [] },
          delivery: { _tag: "delivered" },
          commandId: null,
          offer: { kind: "use-screen", goal: "Export the hours", brief: "Ana's team is Blue." },
        },
      });
      yield* link.ask({ _tag: "written", text: "Export the hours", offer: offer.id }, picture);
      yield* link.reply;
      const text = models[0]?.turns[0]?.text;
      assert.include(text, "Export the hours");
      assert.include(text, "Ana's team is Blue.");
      assert.include(text, "The words are yours, not theirs");

      // Nor are they theirs to the main session, afterwards.
      yield* ended(bot.id);
      yield* link.say({ type: "bye" });
      yield* Fiber.await(link.serving);
      yield* sendToBot(bot.id, "Thanks!");
      yield* nextTurn(bot.id);
      const control = yield* TestEngineControl;
      const told = (yield* control.dispatches(yield* engineSession(bot.id))).at(-1)?.text ?? "";
      assert.match(told, /from="you" offered="pressed"[^>]*>\s*Export the hours/);
    }),
  ),
);

it.effect("is one entry for all of a time on the screen, which its main session is told of", () =>
  inDomain(
    Effect.gen(function* () {
      const control = yield* TestEngineControl;
      const { bot, link } = yield* onScreen([
        { account: CLAUDE, replies: [says("done : Dark mode is on."), says("done : And off.")] },
      ]);
      assert.deepStrictEqual(yield* runsOf(bot.id), []);
      yield* link.request({ text: "Turn on dark mode" });
      yield* link.reply;
      yield* link.request({ text: "Turn it off again" });
      yield* link.reply;
      yield* ended(bot.id);
      assert.deepStrictEqual(
        (yield* runsOf(bot.id)).map(({ status }) => status._tag),
        ["live"],
      );
      yield* link.say({ type: "bye" });
      yield* Fiber.await(link.serving);
      assert.deepStrictEqual(
        (yield* runsOf(bot.id)).map(({ status }) => status._tag),
        ["ended"],
      );

      yield* sendToBot(bot.id, "Thanks!");
      yield* nextTurn(bot.id);
      const told = (yield* control.dispatches(yield* engineSession(bot.id))).at(-1)?.text ?? "";
      assert.strictEqual(told.split("on their own computer's screen").length, 2);
      const read = yield* (yield* BotTools).call({
        requestId: "read-screen-runs",
        sessionId: yield* engineSession(bot.id),
        tool: "read_screen_runs",
        arguments: {},
      });
      if (read._tag !== "text") return yield* Effect.die(`Answered ${read._tag}`);
      for (const text of [told, read.text]) {
        assert.include(text, "Turn on dark mode");
        assert.include(text, "You said: Dark mode is on.");
        assert.include(text, "Turn it off again");
      }
    }),
  ),
);

it.effect("ends at a done with no words beside a click only once the screen has changed", () =>
  inDomain(
    Effect.gen(function* () {
      const { bot, link, models } = yield* onScreen([
        {
          account: CLAUDE,
          replies: [
            says("click 10,20 : Orders", "done"),
            says("click 10,20 : Orders", "done"),
            says("ask : Delete it?", "click 10,20 : Delete", "done"),
            says("done"),
          ],
        },
      ]);
      yield* link.request({ text: "Open the orders" });
      // The first click changed nothing to see.
      yield* link.looked(yield* link.reply, { picture: null });
      yield* link.looked(yield* link.reply);
      assert.strictEqual((yield* link.next("reply-end")).next, "nothing");
      assert.strictEqual(models[0]?.turns.length, 2);
      assert.strictEqual((yield* ended(bot.id)).ended, "done");

      // What it had to ask about is looked at, whatever the screen shows.
      yield* link.request({ text: "Delete the first" });
      yield* link.looked(yield* link.reply);
      assert.strictEqual((yield* link.reply).next, "nothing");
      assert.strictEqual(models[0]?.turns.length, 4);
    }),
  ),
);

it.effect(
  "holds back a done written beside a click until the bot has seen what the click did",
  () =>
    inDomain(
      Effect.gen(function* () {
        const { link, models } = yield* onScreen([
          {
            account: CLAUDE,
            replies: [says("click 10,20 : Send", "done : Sent."), says("done : Sent.")],
          },
        ]);
        yield* link.request({ text: "Send it" });
        const first = yield* link.reply;
        assert.deepStrictEqual(
          [first.commands.map(({ tag }) => tag), first.next],
          [["click"], "look"],
        );
        yield* link.looked(first);
        assert.strictEqual((yield* link.reply).next, "nothing");
        assert.include(models[0]?.turns[1]?.text, "say it once the picture shows it");
      }),
    ),
);

it.effect("stops reading a reply at a line it cannot read, and tells the bot which", () =>
  inDomain(
    Effect.gen(function* () {
      const { link, models } = yield* onScreen([
        {
          account: CLAUDE,
          replies: [says("click 10,20 : Menu", "click the second item", "type : x"), says("done")],
        },
      ]);
      yield* link.request({ text: "Open the menu" });
      const first = yield* link.reply;
      assert.deepStrictEqual(
        first.commands.map(({ tag }) => tag),
        ["click"],
      );
      yield* link.looked(first);
      yield* link.reply;
      assert.include(models[0]?.turns[1]?.text, "`click the second item`");
    }),
  ),
);

it.effect("cuts a reply short once a command was not done, and says why", () =>
  inDomain(
    Effect.gen(function* () {
      const { link, models } = yield* onScreen([
        {
          account: CLAUDE,
          replies: [{ pieces: ["click 10,20 : Save\n"], end: "hangs" }, says("done")],
        },
      ]);
      yield* link.request({ text: "Save it" });
      const { reply } = yield* link.next("reply");
      const { id } = yield* link.next("command");
      yield* link.looked(
        { id: reply, commands: [{ id }] },
        { outcome: { _tag: "not-done", reason: "changed" } },
      );
      yield* link.reply;
      assert.strictEqual(models[0]?.interrupted(), 1);
      assert.include(models[0]?.turns[1]?.text, "the screen had changed there");
    }),
  ),
);

it.effect("says how much of a text was typed, when it was stopped in the middle of it", () =>
  inDomain(
    Effect.gen(function* () {
      const { link, models } = yield* onScreen([
        {
          account: CLAUDE,
          replies: [
            { pieces: ["type : The meeting is on ", "Tuesday"], end: "hangs" },
            says("done"),
          ],
        },
      ]);
      yield* link.speak("Write that the meeting is on Tuesday", false);
      const { reply } = yield* link.next("reply");
      const typed = yield* link.next("command");
      assert.deepStrictEqual(typed.command, { _tag: "type", text: "The meeting is on" });
      yield* link.looked(
        { id: reply, commands: [typed] },
        {
          said: {
            text: "Write that the meeting is on Tuesday, no, Wednesday",
            over: true,
            since: null,
          },
        },
      );
      yield* link.reply;
      assert.include(models[0]?.turns[1]?.text, "`type : The meeting is on` ran.");
    }),
  ),
);

it.effect("leaves what it was at for what the person asks next", () =>
  inDomain(
    Effect.gen(function* () {
      const { bot, link, models } = yield* onScreen([
        {
          account: CLAUDE,
          replies: [{ pieces: ["doing : Searching\n"], end: "hangs" }, says("done : Closed.")],
        },
      ]);
      yield* link.request({ text: "Find the report" });
      yield* link.next("command");
      yield* link.request({ text: "Never mind, close this" });
      yield* link.reply;
      assert.include(models[0]?.turns[1]?.text, "Leave what you were at.");
      yield* ended(bot.id);
      assert.deepStrictEqual(
        (yield* kept(bot.id)).map((one) => [one.asked, one.ended]),
        [
          ["Find the report", "stopped"],
          ["Never mind, close this", "done"],
        ],
      );
    }),
  ),
);

it.effect("takes the same look again, in a new conversation, when the model said nothing", () =>
  inDomain(
    Effect.gen(function* () {
      const broke = new ScreenModelFailed({ reason: "unavailable", detail: "gone" });
      const { link, models } = yield* onScreen([
        {
          account: CLAUDE,
          replies: [
            ...Array.from({ length: 4 }, () => says("click 10,20 : Next")),
            { pieces: [], end: broke },
            says("done : Here."),
          ],
        },
      ]);
      yield* link.request({ text: "Where is it?" });
      for (let looks = 1; looks <= 4; looks++) yield* link.looked(yield* link.reply);
      assert.strictEqual((yield* link.reply).next, "nothing");
      // The one readied to take over was open by then: what ended the first may have ended it.
      assert.strictEqual(models[0]?.opened.length, 3);
      assert.include(models[0]?.turns[5]?.text, "Where is it?");
    }),
  ),
);

it.effect("goes on with another account once one has no allowance left, told what was done", () =>
  inDomain(
    Effect.gen(function* () {
      const limit = new ScreenModelFailed({ reason: "limit", detail: "used up" });
      const { link, ready, models } = yield* onScreen([
        {
          account: CLAUDE,
          replies: [
            says("doing : Opening it", "draw rect 10,20 30,40", "click 10,20 : Open"),
            { pieces: [], end: limit },
          ],
        },
        { account: CODEX, replies: [says("done : Open.")] },
      ]);
      assert.strictEqual(ready.account, "Claude");
      yield* link.request({ text: "Open the file" });
      yield* link.looked(yield* link.reply, { drawn: true });
      assert.strictEqual((yield* link.next("ready")).account, "Codex");
      assert.strictEqual((yield* link.reply).next, "nothing");
      const told = models[1]?.turns[0]?.text;
      assert.include(told, "Open the file");
      assert.include(told, "- Opening it");
      // It may not see it on the picture, and is the one asked to change it.
      assert.include(told, "- `draw rect 10,20 30,40`");
    }),
  ),
);

it.effect(
  "runs only on the account the person chose, until they leave it to the server again",
  () =>
    inDomain(
      Effect.gen(function* () {
        const settings = yield* SettingsService;
        const choose = (changes: SettingsChange) =>
          settings.update({ commandId: command(), changes });
        const usedUp: ScriptedReply = {
          pieces: [],
          end: new ScreenModelFailed({ reason: "limit", detail: "used up" }),
        };
        yield* choose({ screenProvider: CLAUDE });
        // Another setting saved leaves the choice as it is.
        yield* choose({ operatorName: "Ada" });
        const { link, ready, models } = yield* onScreen([
          { account: CLAUDE, replies: [usedUp, usedUp] },
          { account: CODEX, replies: [says("done : Open.")] },
        ]);
        assert.strictEqual(ready.account, "Claude");
        yield* link.request({ text: "Open the file" });
        assert.strictEqual((yield* link.next("failed")).reason, "limit");

        yield* choose({ screenProvider: null });
        yield* link.request({ text: "Open the file" });
        while ((yield* link.next("ready")).account !== "Codex");
        assert.strictEqual((yield* link.reply).next, "nothing");
        assert.strictEqual(models[1]?.turns.length, 1);
      }),
    ),
);

it.effect("does what the person says while they say it, and keeps all they said", () =>
  inDomain(
    Effect.gen(function* () {
      const { bot, link, models } = yield* onScreen([
        {
          account: CLAUDE,
          replies: [
            says("listen"),
            says("click 10,20 : Orders"),
            says("listen"),
            says("done"),
            says("listen"),
          ],
        },
      ]);
      yield* link.speak("Open the", false);
      const first = yield* link.reply;
      assert.deepStrictEqual([first.commands, first.next], [[], "words"]);
      yield* link.looked(first, {
        said: { text: "Open the orders", over: false, since: null },
        picture: null,
      });
      const second = yield* link.reply;
      assert.deepStrictEqual(
        [second.commands.map(({ tag }) => tag), second.next],
        [["click"], "look"],
      );
      yield* link.looked(second);
      const third = yield* link.reply;
      assert.strictEqual(third.next, "words");
      yield* link.looked(third, {
        said: { text: "Open the orders, please", over: true, since: null },
        picture: null,
      });
      assert.strictEqual((yield* link.reply).next, "nothing");
      const all = yield* ended(bot.id);
      assert.deepStrictEqual([all.asked, all.ended], ["Open the orders, please", "done"]);

      // Only a screen that changed goes to the model again.
      assert.deepStrictEqual(
        models[0]?.turns.map((turn) => turn.picture !== null),
        [true, false, true, false],
      );

      // Talk that asks nothing of the bot leaves nothing in the conversation.
      yield* link.speak("Anyway, Bia called.", true);
      const last = yield* link.reply;
      assert.deepStrictEqual([last.commands, last.next], [[], "nothing"]);
      assert.strictEqual((yield* kept(bot.id)).length, 1);
    }),
  ),
);

it.effect("cuts a reply short for what the person says next, and tells the bot what ran", () =>
  inDomain(
    Effect.gen(function* () {
      const { link, models } = yield* onScreen([
        {
          account: CLAUDE,
          replies: [{ pieces: ["click 10,20 : Orders\n"], end: "hangs" }, says("listen")],
        },
      ]);
      yield* link.speak("Open the orders", false);
      const { reply } = yield* link.next("reply");
      const { id } = yield* link.next("command");
      yield* link.looked(
        { id: reply, commands: [{ id }] },
        {
          outcome: { _tag: "not-done", reason: "said" },
          said: { text: "Open the orders, no, wait", over: false, since: null },
        },
      );
      assert.strictEqual((yield* link.reply).next, "words");
      assert.include(models[0]?.turns[1]?.text, "said more first");
      assert.include(models[0]?.turns[1]?.text, "Open the orders, no, wait");
    }),
  ),
);

it.effect("answers what was said while a reply that broke off was asked for again", () =>
  inDomain(
    Effect.gen(function* () {
      const { link, models } = yield* onScreen([
        {
          account: CLAUDE,
          replies: [
            { pieces: [], end: new ScreenModelFailed({ reason: "unavailable", detail: "gone" }) },
            { pieces: [], end: "hangs" },
            says("click 30,40 : Customers"),
          ],
        },
      ]);
      yield* link.speak("Open the orders", true);
      const { reply } = yield* link.next("reply");
      // The same reply: what the app says to it counts whenever it comes.
      assert.strictEqual((yield* link.next("reply")).reply, reply);
      while (models[0]?.turns.length !== 2) yield* Effect.yieldNow;
      yield* link.looked(
        { id: reply, commands: [] },
        { said: { text: "Open the orders, no, the customers", over: true, since: null } },
      );
      assert.strictEqual((yield* link.reply).commands.length, 1);
      const text = models[0]?.turns[2]?.text;
      assert.include(text, "A new request, aloud.");
      assert.include(text, "no, the customers");
    }),
  ),
);

it.effect("tells the model again what one it never began to answer was to tell it", () =>
  inDomain(
    Effect.gen(function* () {
      const { link, models } = yield* onScreen([
        {
          account: CLAUDE,
          replies: [says("click 10,20 : Save"), { pieces: [], end: "hangs" }, says("done")],
        },
      ]);
      yield* link.request({ text: "Save it" });
      yield* link.looked(yield* link.reply, {
        outcome: { _tag: "not-done", reason: "changed" },
      });
      const { reply } = yield* link.next("reply");
      while (models[0]?.turns.length !== 2) yield* Effect.yieldNow;
      yield* link.looked(
        { id: reply, commands: [] },
        { said: { text: "Hurry", over: true, since: null } },
      );
      yield* link.reply;
      const text = models[0]?.turns[2]?.text;
      assert.include(text, "the screen had changed there");
      assert.include(text, "Hurry");
    }),
  ),
);

it.effect("ends minutes of talk it did nothing about as if nothing had been asked", () =>
  inDomain(
    Effect.gen(function* () {
      const { bot, link } = yield* onScreen([
        { account: CLAUDE, replies: Array.from({ length: 80 }, () => says("listen")) },
      ]);
      yield* link.speak("So, as I", false);
      let last = yield* link.reply;
      for (let looks = 1; looks < 80; looks++) {
        yield* link.looked(last, { said: { text: `So, as I ${looks}`, over: false, since: null } });
        last = yield* link.reply;
      }
      assert.strictEqual(last.next, "words");
      yield* link.looked(last, { said: { text: "So, as I said", over: false, since: null } });
      assert.strictEqual((yield* link.next("reply-end")).next, "nothing");
      assert.deepStrictEqual(yield* runsOf(bot.id), []);
    }),
  ),
);

it.effect("goes on with what it was at after words that ask nothing, and ends once told so", () =>
  inDomain(
    Effect.gen(function* () {
      const { bot, link, models } = yield* onScreen([
        {
          account: CLAUDE,
          replies: [says("click 10,20 : Save"), says("listen"), says("listen")],
        },
      ]);
      yield* link.request({ text: "Save it" });
      yield* link.looked(yield* link.reply, {
        said: { text: "Hm, nice.", over: true, since: null },
      });
      const idle = yield* link.reply;
      assert.strictEqual(idle.next, "look");
      yield* link.looked(idle);
      assert.strictEqual((yield* link.reply).next, "nothing");
      assert.include(models[0]?.turns[2]?.text, "nothing more came");
      assert.strictEqual((yield* ended(bot.id)).ended, "done");
    }),
  ),
);

it.effect("sees the screen and names what is on it before the person has said a word", () =>
  inDomain(
    Effect.gen(function* () {
      const { bot, link, models } = yield* onScreen([
        {
          account: CLAUDE,
          names: "- 40,20 Orders\nNew order",
          replies: [says("listen"), says("done")],
        },
      ]);
      yield* link.say({ type: "glance", picture, pointer: null, drawn: false });
      assert.deepStrictEqual((yield* link.next("names")).names, [
        { name: "Orders", at: { x: 40, y: 20 } },
        { name: "New order", at: null },
      ]);
      while ((models[0]?.turns.length ?? 0) < 1) yield* Effect.yieldNow;
      yield* link.request({ text: "Open the orders" }, null);
      yield* link.reply;
      assert.strictEqual(models[0]?.turns[1]?.picture, null);
      assert.strictEqual((yield* ended(bot.id)).asked, "Open the orders");
    }),
  ),
);

it.effect(
  "has the bot's own model say what the person's words mean for what is on the screen",
  () =>
    inDomain(
      Effect.gen(function* () {
        const asked: Array<string> = [];
        const answers = ["`press 2`", "Yes.", "press 9"];
        const { link } = yield* onScreen([
          {
            account: CLAUDE,
            replies: [],
            judges: (text) => {
              // It is asked this ahead of any words, as it opens.
              if (text === SCREEN_JUDGE_READY) return "press 2";
              asked.push(text);
              return answers.shift() ?? "";
            },
          },
        ]);
        const free = { _tag: "free", pressed: null, leaving: false } as const;
        const heard = Effect.fn("test.heard")(function* (
          said: string,
          moment: ScreenMoment,
          names: ReadonlyArray<string> | null = null,
        ) {
          yield* link.say({ type: "heard", id: ScreenHeardId.make(1), said, moment, names });
          return (yield* link.next("judged")).meaning;
        });
        assert.deepStrictEqual(yield* heard("Open the customers", free, ["Orders", "Customers"]), {
          _tag: "press",
          nth: 1,
        });
        assert.include(asked.at(-1), '2 "Customers"');
        const question = { _tag: "question", text: "Delete it?", told: null, before: "" } as const;
        assert.deepStrictEqual(yield* heard("Go on then", question), { _tag: "yes" });
        // Nothing on the screen has that number.
        assert.deepStrictEqual(yield* heard("Open it", free), { _tag: "unknown" });
      }),
    ),
);

it.effect("shows the screen ahead of a request only to an account that is still there", () =>
  inDomain(
    Effect.gen(function* () {
      const { link, models } = yield* onScreen([
        { account: CLAUDE, replies: [] },
        { account: CODEX, names: "Orders", replies: [says("listen")] },
      ]);
      yield* (yield* TestDomain.TestProviders).setStatus(CLAUDE, {
        _tag: "unavailable",
        checking: false,
        reason: "disabled",
      });
      yield* link.say({ type: "glance", picture, pointer: null, drawn: false });
      assert.strictEqual((yield* link.next("ready")).account, "Codex");
      assert.deepStrictEqual((yield* link.next("names")).names, [{ name: "Orders", at: null }]);
      assert.deepStrictEqual(models[0]?.turns, []);
    }),
  ),
);

it.effect("has an account with a live voice hear the person, whichever one the bot runs on", () =>
  inDomain(
    Effect.gen(function* () {
      const offers: Array<string> = [];
      let hungUp = 0;
      const lost = yield* Deferred.make<never, ScreenModelFailed>();
      const ears: ScreenEars = {
        open: Effect.succeed({
          gone: Effect.succeed(false),
          take: ({ offer }) =>
            Effect.acquireRelease(
              Effect.sync(() => {
                offers.push(offer);
                return { answer: `answer to ${offer}`, ended: Deferred.await(lost) };
              }),
              () => Effect.sync(() => void hungUp++),
            ),
        }),
      };
      const { link, ready } = yield* onScreen([
        { account: CLAUDE, replies: [] },
        { account: CODEX, ears, replies: [] },
      ]);
      assert.deepStrictEqual(
        [ready.account, ready.hears],
        ["Claude", { live: "Codex", phrases: null }],
      );
      yield* link.say({ type: "listen", id: nth(1), offer: "one", language: "en" });
      assert.deepStrictEqual(yield* link.next("listening"), {
        type: "listening",
        id: nth(1),
        account: "Codex",
        answer: "answer to one",
      });
      yield* link.say({ type: "listen", id: nth(2), offer: "two", language: "en" });
      assert.strictEqual((yield* link.next("listening")).answer, "answer to two");
      assert.strictEqual(hungUp, 1);
      yield* Deferred.fail(lost, new ScreenModelFailed({ reason: "limit", detail: "used up" }));
      assert.deepStrictEqual(yield* link.next("deaf"), {
        type: "deaf",
        id: nth(2),
        reason: "limit",
      });
      assert.strictEqual(hungUp, 2);
    }),
  ),
);

it.effect("readies other ears for a call when those that waited for it are gone", () =>
  inDomain(
    Effect.gen(function* () {
      let opened = 0;
      const ears: ScreenEars = {
        open: Effect.sync(() => {
          const answer = `ears ${(opened += 1)}`;
          return {
            gone: Effect.succeed(answer === "ears 1"),
            take: () => Effect.succeed({ answer, ended: Effect.never }),
          };
        }),
      };
      const { link } = yield* onScreen([{ account: CODEX, ears, replies: [] }]);
      yield* link.say({ type: "listen", id: nth(1), offer: "one", language: "en" });
      assert.strictEqual((yield* link.next("listening")).answer, "ears 2");
    }),
  ),
);

it.effect("has the next call go to another account once one did not take it", () =>
  inDomain(
    Effect.gen(function* () {
      const asked: Array<string> = [];
      const rang = yield* Deferred.make<void>();
      const earsOf = (name: string, takes: boolean): ScreenEars => ({
        open: Effect.succeed({
          gone: Effect.succeed(false),
          take: () =>
            Effect.suspend(() => {
              asked.push(name);
              return takes
                ? Effect.succeed({ answer: "answer", ended: Effect.never })
                : Effect.andThen(Deferred.succeed(rang, undefined), Effect.never);
            }),
        }),
      });
      const { link, ready } = yield* onScreen([
        { account: CLAUDE, ears: earsOf("Claude", false), replies: [] },
        { account: CODEX, ears: earsOf("Codex", true), replies: [] },
      ]);
      assert.strictEqual(ready.hears.live, "Claude");
      yield* link.say({ type: "listen", id: nth(1), offer: "one", language: "en" });
      yield* Deferred.await(rang);
      yield* TestClock.adjust("12 seconds");
      yield* link.next("deaf");
      yield* link.say({ type: "listen", id: nth(2), offer: "two", language: "en" });
      assert.strictEqual((yield* link.next("listening")).account, "Codex");
      assert.deepStrictEqual(asked, ["Claude", "Codex"]);
    }),
  ),
);

it.effect("says so when something can hear the person that could not before", () =>
  inDomain(
    Effect.gen(function* () {
      const { setStatus } = yield* TestDomain.TestProviders;
      const gone = { _tag: "unavailable", checking: false, reason: "disabled" } as const;
      yield* setStatus(CODEX, gone);
      const ears: ScreenEars = {
        open: Effect.succeed({
          gone: Effect.succeed(false),
          take: () => Effect.succeed({ answer: "answer", ended: Effect.never }),
        }),
      };
      const { link, ready } = yield* onScreen([
        { account: CLAUDE, replies: [] },
        { account: CODEX, ears, replies: [] },
      ]);
      assert.deepStrictEqual(ready.hears, { live: null, phrases: null });
      yield* setStatus(CODEX, { _tag: "ready" });
      const { account, hears } = yield* link.next("ready");
      assert.deepStrictEqual([account, hears.live], ["Claude", "Codex"]);
    }),
  ),
);

it.effect("answers a recording nothing wrote down, and goes on with the next", () =>
  inDomain(
    Effect.gen(function* () {
      const { link, models } = yield* onScreen([
        { account: CODEX, hears: true, replies: [{ pieces: [], end: "hangs" }, says("Open it")] },
      ]);
      yield* link.say({ type: "phrase", id: nth(1), wav: new Uint8Array([9]) });
      yield* link.say({ type: "phrase", id: nth(1), wav: new Uint8Array([8]) });
      while (models[0]?.turns.length !== 1) yield* Effect.yieldNow;
      yield* TestClock.adjust("45 seconds");
      assert.strictEqual((yield* link.next("deaf")).reason, "unavailable");
      assert.strictEqual((yield* link.next("phrase")).text, "");
      assert.strictEqual((yield* link.next("phrase")).text, "Open it");
    }),
  ),
);

it.effect("has a model that takes sound write down each phrase where nothing hears live", () =>
  inDomain(
    Effect.gen(function* () {
      const { link, ready, models } = yield* onScreen([
        { account: CODEX, hears: true, replies: [says("Open the orders"), says("-")] },
      ]);
      assert.deepStrictEqual(ready.hears, { live: null, phrases: "Codex" });
      yield* link.say({ type: "phrase", id: nth(1), wav: new Uint8Array([9]) });
      yield* link.say({ type: "phrase", id: nth(1), wav: new Uint8Array([8]) });
      assert.strictEqual((yield* link.next("phrase")).text, "Open the orders");
      assert.strictEqual((yield* link.next("phrase")).text, "");
      assert.deepStrictEqual(
        models[0]?.turns.map(({ speech }) => speech),
        [new Uint8Array([9]), new Uint8Array([8])],
      );
    }),
  ),
);

it.effect("keeps of a request that was stopped only what the app surely came to", () =>
  inDomain(
    Effect.gen(function* () {
      const { bot, link } = yield* onScreen([
        {
          account: CLAUDE,
          replies: [
            { pieces: ["doing : Sending it\nclick 10,20 : Send\nsay : Sent.\n"], end: "hangs" },
          ],
        },
      ]);
      yield* link.request({ text: "Send it" });
      for (let come = 0; come < 3; come++) yield* link.next("command");
      yield* link.say({ type: "stop" });
      assert.deepStrictEqual((yield* ended(bot.id)).steps, [{ _tag: "did", text: "Sending it" }]);
    }),
  ),
);

it.effect("keeps the answer to a question when it is stopped right after, and asks anew", () =>
  inDomain(
    Effect.gen(function* () {
      const { bot, link, models } = yield* onScreen([
        {
          account: CLAUDE,
          replies: [
            { pieces: ["click 5,5 : Send\nask : To everyone?\nclick 10,20 : OK\n"], end: "hangs" },
            says("done"),
          ],
        },
      ]);
      yield* link.request({ text: "Send it" });
      yield* link.next("command");
      const { id } = yield* link.next("command");
      yield* link.say({ type: "answered", id, yes: true });
      yield* link.say({ type: "stop" });
      assert.deepStrictEqual((yield* ended(bot.id)).steps, [
        { _tag: "asked", text: "To everyone?", yes: true },
      ]);
      yield* link.request({ text: "Only to Bia" });
      yield* link.reply;
      assert.include(models[0]?.turns[1]?.text, "Leave what you were at.");
    }),
  ),
);

it.effect("takes a deleted bot off the screen", () =>
  inDomain(
    Effect.gen(function* () {
      const { bot, link } = yield* onScreen([
        { account: CLAUDE, replies: [{ pieces: ["doing : Reading\n"], end: "hangs" }] },
      ]);
      yield* link.request({ text: "Read this" });
      yield* link.next("command");
      yield* (yield* Bots).remove({ commandId: command(), botId: bot.id, deleteFiles: true });
      assert.strictEqual((yield* link.next("refused")).reason, "bot");
      assert.strictEqual(yield* Queue.take(link.closed), 1000);
    }),
  ),
);

it.effect(
  "counts a bot at work on a screen as working, and a Stop from anywhere ends it there",
  () =>
    inDomain(
      Effect.gen(function* () {
        const work = yield* RunningWork;
        const { bot, link } = yield* onScreen([
          { account: CLAUDE, replies: [{ pieces: ["doing : Reading\n"], end: "hangs" }] },
        ]);
        const now = Effect.all({
          onScreen: Effect.map((yield* BotStore).find(bot.id), (found) =>
            Option.exists(found, (stored) => stored.bot.onScreen),
          ),
          everywhere: work.everywhere,
          claude: work.botsOn(CLAUDE),
          codex: work.botsOn(CODEX),
        });
        const idle = { onScreen: false, everywhere: [], claude: [], codex: [] };
        assert.deepStrictEqual(yield* now, idle);
        yield* link.request({ text: "Read this" });
        yield* link.next("command");
        assert.deepStrictEqual(yield* now, {
          onScreen: true,
          everywhere: [bot.id],
          claude: [bot.id],
          codex: [],
        });
        yield* (yield* Stops).stopBot({ commandId: command(), botId: bot.id });
        yield* link.next("halt");
        assert.strictEqual((yield* ended(bot.id)).ended, "stopped");
        assert.deepStrictEqual(yield* now, idle);
      }),
    ),
);

it.effect(
  "readies the AI before the person has agreed, tells it nothing, and names the account",
  () =>
    inDomain(
      Effect.gen(function* () {
        const scripted = scriptedScreenModel({ hears: false, replies: [] });
        yield* (yield* TestScreenModels).set(CLAUDE, scripted.model);
        const bot = yield* createBot("Ana");
        const link = yield* openLink();
        yield* link.say({
          type: "hello",
          protocol: SCREEN_LINK_PROTOCOL_VERSION,
          botId: bot.id,
          system: "linux",
          agreed: false,
          acts: true,
          draws: true,
        });
        assert.strictEqual((yield* link.next("ready")).account, "Claude");
        yield* link.say({ type: "bye" });
        yield* Fiber.await(link.serving);
        assert.strictEqual(scripted.readied(), 1);
        assert.deepStrictEqual(scripted.opened, []);
      }),
    ),
);

it.effect(
  "leaves an account that was turned off between two requests, and keeps one that is there",
  () =>
    inDomain(
      Effect.gen(function* () {
        const { link, ready, models } = yield* onScreen([
          { account: CLAUDE, replies: [says("done : One."), says("done : Two.")] },
          { account: CODEX, replies: [says("done : Three.")] },
        ]);
        assert.strictEqual(ready.account, "Claude");
        yield* link.request({ text: "One" });
        yield* link.reply;
        yield* link.request({ text: "Two" });
        yield* link.reply;
        // One conversation for both.
        assert.strictEqual(models[0]?.opened.length, 1);
        yield* (yield* TestDomain.TestProviders).setStatus(CLAUDE, {
          _tag: "unavailable",
          checking: false,
          reason: "disabled",
        });
        yield* link.request({ text: "Three" });
        assert.strictEqual((yield* link.next("ready")).account, "Codex");
        yield* link.reply;
        assert.include(models[1]?.turns[0]?.text, "Three");
      }),
    ),
);

it.effect("refuses a run no account can do, and a link that speaks another version", () =>
  inDomain(
    Effect.gen(function* () {
      const bot = yield* createBot("Ana");
      const hello = {
        type: "hello",
        protocol: SCREEN_LINK_PROTOCOL_VERSION,
        botId: bot.id,
        system: "linux",
        agreed: true,
        acts: true,
        draws: true,
      } as const;
      const link = yield* openLink();
      yield* link.say(hello);
      assert.strictEqual((yield* link.next("refused")).reason, "no-account");

      const newer = yield* openLink();
      yield* newer.say({ ...hello, protocol: SCREEN_LINK_PROTOCOL_VERSION + 1 });
      assert.strictEqual(yield* Queue.take(newer.closed), SCREEN_CLOSE_CODES.version);

      // One the person has not agreed to takes nobody's place.
      const asking = yield* openLink();
      yield* asking.say({ ...hello, agreed: false });
      yield* asking.next("refused");
      assert.strictEqual(yield* Queue.size(link.closed), 0);

      const other = yield* openLink();
      yield* other.say(hello);
      assert.strictEqual(yield* Queue.take(link.closed), SCREEN_CLOSE_CODES.replaced);
      yield* other.say({ type: "bye" });
      yield* Fiber.await(other.serving);
      assert.strictEqual(yield* Queue.take(other.closed), 1000);
    }),
  ),
);

it.effect("ends a run the server went away in the middle of, once it is back", () =>
  Effect.gen(function* () {
    const first = yield* Scope.make();
    const bot = yield* Effect.gen(function* () {
      const { bot, link } = yield* onScreen([
        { account: CLAUDE, replies: [{ pieces: ["say : One moment\n"], end: "hangs" }] },
      ]);
      yield* link.request({ text: "Fix it" });
      yield* link.next("command");
      // As a server that was killed leaves it: nothing closed the entry.
      return { ...bot, run: (yield* runsOf(bot.id)).at(-1) };
    }).pipe(Effect.provide(Domain.layer), Scope.provide(first));
    assert.strictEqual(bot.run?.status._tag, "live");
    yield* Effect.gen(function* () {
      const entries = yield* Entries;
      if (bot.run !== undefined) yield* entries.update(bot.run);
    }).pipe(Effect.provide(Domain.layer));
    const after = yield* runsOf(bot.id).pipe(Effect.provide(Domain.layer));
    assert.strictEqual(after.at(-1)?.status._tag, "ended");
  }).pipe(Effect.provide(TestDomain.machine)),
);
