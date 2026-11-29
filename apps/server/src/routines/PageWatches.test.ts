// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { type BotId, type PageTrigger, type Routine, RoutineId } from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import * as TestClock from "effect/testing/TestClock";
import type { RenderedPage } from "../browser/server/ServerHost.ts";
import { json, Time } from "../persistence/columns.ts";
import { TestServerBrowser } from "../testing/browser.ts";
import * as TestDomain from "../testing/domain.ts";
import { command, conversation, createBot, until } from "../testing/turns.ts";
import { CatchUpNote } from "../turns/model.ts";
import { PageRunDataJson } from "./pageRuns.ts";
import { WATCH_LIMITS } from "./PageWatches.ts";
import { Routines } from "./Routines.ts";

/**
 * Page watches (`PageWatches.ts`, decision 0127) over the server's browser as
 * a fake that shows what a test sets, on the test clock: what the watch reads,
 * when a change runs its routine, and when it stops.
 */

const URL = "https://flights.example/lisbon";

const priceWatch: PageTrigger = {
  _tag: "page",
  url: URL,
  target: { labels: ["Price per adult"], lines: 1 },
  condition: { _tag: "changes" },
  ignore: [],
  everyMinutes: 15,
  via: "browser",
  summary: "the price of the flight to Lisbon changes",
};

/** The page as the browser shows it, with `price` under its label. */
const pricePage = (price: string): RenderedPage => ({
  status: 200,
  finalUrl: URL,
  text: `Flight to Lisbon\nPrice per adult\n${price}\nTaxes included`,
  password: false,
  markup: "<html><body>",
});

const shows = (page: RenderedPage | null) =>
  Effect.gen(function* () {
    yield* (yield* TestServerBrowser).show(URL, page);
  });

const createWatch = (botId: BotId, trigger: PageTrigger = priceWatch) =>
  Effect.gen(function* () {
    return yield* (yield* Routines).create({
      commandId: command(),
      botId,
      draft: { name: "Lisbon fare", instruction: "Tell me the new fare.", trigger },
      author: { _tag: "operator" },
    });
  });

/** The routine as the operator sees it now. */
const current = (routine: Routine) =>
  Effect.gen(function* () {
    const found = (yield* (yield* Routines).list(routine.botId)).find(
      (candidate) => candidate.id === routine.id,
    );
    if (found === undefined) return yield* Effect.die("The routine is gone");
    return found;
  });

/** What the routine's watch has seen of its part; null before its first read. */
const seenBy = (routine: Routine) =>
  Effect.map(current(routine), (now) => (now.watch?._tag === "watching" ? now.watch.seen : null));

const runsOf = (routineId: RoutineId) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return yield* SqlSchema.findAll({
      Request: RoutineId,
      Result: Schema.Struct({ trigger_data: Schema.NullOr(PageRunDataJson) }),
      execute: (id) =>
        sql`SELECT trigger_data FROM routine_runs WHERE routine_id = ${id} ORDER BY rowid`,
    })(routineId).pipe(Effect.orDie);
  });

const notesOf = (botId: BotId) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return yield* SqlSchema.findAll({
      Request: Schema.String,
      Result: Schema.Struct({ note_json: json(CatchUpNote) }),
      execute: (bot) => sql`SELECT note_json FROM catch_up_notes WHERE bot_id = ${bot}`,
    })(botId).pipe(Effect.orDie);
  });

/** When the watch reads next, and when it last changed. */
const watchTimes = (routineId: RoutineId) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return yield* SqlSchema.findOne({
      Request: RoutineId,
      Result: Schema.Struct({ next_at: Time, updated_at: Schema.String }),
      execute: (id) =>
        sql`SELECT next_at, updated_at FROM routine_page_watches WHERE routine_id = ${id}`,
    })(routineId).pipe(Effect.orDie);
  });

/**
 * Sets the clock to when the watch reads next, and waits for that read: one
 * read each time, whatever the interval's jitter drew, as the clock wakes
 * nothing past the read that is due.
 */
const nextRead = (routine: Routine) =>
  Effect.gen(function* () {
    const before = yield* watchTimes(routine.id);
    yield* TestClock.setTime(DateTime.toEpochMillis(before.next_at));
    yield* until(Effect.map(watchTimes(routine.id), (now) => now.updated_at !== before.updated_at));
  });

describe("a page watch", () => {
  it.effect("runs once a change holds a minute later, with the part before and after", () =>
    Effect.gen(function* () {
      const bot = yield* createBot("Ana");
      yield* shows(pricePage("R$ 3.420"));
      const routine = yield* createWatch(bot.id);
      yield* until(Effect.map(seenBy(routine), (seen) => seen === "Price per adult\nR$ 3.420"));

      // A price seen once, and gone at the read that would confirm it, runs nothing.
      yield* shows(pricePage("R$ 2.980"));
      yield* nextRead(routine);
      yield* shows(pricePage("R$ 3.420"));
      yield* nextRead(routine);
      yield* nextRead(routine);
      assert.deepStrictEqual(yield* runsOf(routine.id), []);

      yield* shows(pricePage("R$ 2.980"));
      yield* nextRead(routine);
      assert.deepStrictEqual(yield* runsOf(routine.id), []);
      yield* nextRead(routine);
      yield* until(Effect.map(runsOf(routine.id), (runs) => runs.length === 1));

      const [run] = yield* runsOf(routine.id);
      assert.deepStrictEqual(
        run?.trigger_data === null || run === undefined
          ? undefined
          : [run.trigger_data.before?.text, run.trigger_data.after.text],
        ["Price per adult\nR$ 3.420", "Price per adult\nR$ 2.980"],
      );
      assert.strictEqual(yield* seenBy(routine), "Price per adult\nR$ 2.980");
    }).pipe(Effect.provide(TestDomain.layer)),
  );

  it.effect("stops at a sign-in: it pauses its routine, which says why, and tells the bot", () =>
    Effect.gen(function* () {
      const bot = yield* createBot("Ana");
      yield* shows(pricePage("R$ 3.420"));
      const routine = yield* createWatch(bot.id);
      yield* until(Effect.map(seenBy(routine), (seen) => seen !== null));

      yield* shows({
        status: 200,
        finalUrl: "https://flights.example/account/login?next=/lisbon",
        text: "Sign in to see your fares\nEmail\nPassword",
        password: true,
        markup: "<html><body><form>",
      });
      yield* nextRead(routine);
      const stopped = yield* current(routine);
      assert.strictEqual(stopped.enabled, false);
      assert.strictEqual(
        stopped.watch?._tag === "stopped" ? stopped.watch.reason : null,
        "sign-in",
      );
      assert.deepStrictEqual(
        (yield* conversation(bot.id)).flatMap((entry) =>
          entry._tag === "watch-routine-change" ? [[entry.change, entry.stopped]] : [],
        ),
        [
          ["created", undefined],
          ["stopped", "sign-in"],
        ],
      );
      assert.deepStrictEqual(
        (yield* notesOf(bot.id)).map(({ note_json }) =>
          note_json._tag === "watch-stopped" ? note_json.reason : note_json._tag,
        ),
        ["sign-in"],
      );

      // Turned back on once the person signed in, it reads the page anew.
      yield* shows(pricePage("R$ 3.100"));
      yield* (yield* Routines).update({
        commandId: command(),
        routineId: routine.id,
        changes: { enabled: true },
        author: { _tag: "operator" },
      });
      // Its site was read a moment ago: the next read of it keeps a minute apart.
      yield* TestClock.adjust("1 minute");
      yield* until(Effect.map(seenBy(routine), (seen) => seen === "Price per adult\nR$ 3.100"));
      assert.deepStrictEqual(yield* runsOf(routine.id), []);
    }).pipe(Effect.provide(TestDomain.layer)),
  );

  it.effect("is one of a few the browser keeps: one more is refused, a paused one is not", () =>
    Effect.gen(function* () {
      const bot = yield* createBot("Ana");
      for (let made = 0; made < WATCH_LIMITS.browser; made++) {
        yield* createWatch(bot.id, { ...priceWatch, url: `${URL}/${made}` });
      }
      const refused = yield* Effect.flip(createWatch(bot.id));
      assert.strictEqual(
        refused._tag === "Conflict" ? refused.reason : refused._tag,
        "watches-full",
      );
      const paused = yield* (yield* Routines).create({
        commandId: command(),
        botId: bot.id,
        draft: { name: "Later", instruction: "Tell me.", trigger: priceWatch, enabled: false },
        author: { _tag: "operator" },
      });
      assert.strictEqual(paused.enabled, false);
      const resumed = yield* Effect.flip(
        (yield* Routines).update({
          commandId: command(),
          routineId: paused.id,
          changes: { enabled: true },
          author: { _tag: "operator" },
        }),
      );
      assert.strictEqual(
        resumed._tag === "Conflict" ? resumed.reason : resumed._tag,
        "watches-full",
      );
    }).pipe(Effect.provide(TestDomain.layer)),
  );
});
