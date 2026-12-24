// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import { BotId, type BrowserPageState, BrowserTabRef } from "@j3-bots/contracts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Ref from "effect/Ref";
import * as TestClock from "effect/testing/TestClock";
import { by } from "../testing/browser.ts";
import { type BatchPlanStep, type BatchTab, type BatchTools, runBatch } from "./batch.ts";
import { BrowserToolRefused } from "./Browser.ts";

const ana = by(BotId.make("bot-ana"));
const tab = BrowserTabRef.make("tab-1");
const page = (url: string): BrowserPageState => ({
  tab,
  url,
  title: "",
  loading: false,
  loadError: null,
  dialog: null,
});

const go = (url: string, snapshot = false): BatchPlanStep => ({
  _tag: "navigate",
  snapshot,
  input: { url },
});
const click = (locator: string, snapshot = false): BatchPlanStep => ({
  _tag: "act",
  snapshot,
  action: { action: "click", locator },
});
const waitFor = (text: string): BatchPlanStep => ({
  _tag: "wait",
  snapshot: false,
  input: { text },
});

/**
 * Tools that note each call, as "navigate <url>", "click <locator>", "wait
 * <text>" and "read"; refuse the ones `refused` names with its text; and never
 * end the ones `hanging` names. The page is wherever the last navigation went.
 */
const tools = (
  calls: Array<string>,
  refused: ReadonlyMap<string, string> = new Map(),
  hanging: ReadonlySet<string> = new Set(),
): BatchTools => {
  let at = "about:blank";
  const call = <A>(name: string, value: () => A) =>
    Effect.suspend(() => {
      calls.push(name);
      const text = refused.get(name);
      if (text !== undefined) return Effect.fail(new BrowserToolRefused({ text }));
      return hanging.has(name) ? Effect.never : Effect.sync(value);
    });
  return {
    navigate: (_reader, input) =>
      call(`navigate ${input.url ?? ""}`, () => {
        at = input.url ?? at;
        return page(at);
      }),
    act: (_reader, _tab, action) =>
      call(`${action.action} ${"locator" in action ? (action.locator ?? "") : ""}`, () => ({})),
    waitFor: (_reader, input) => call(`wait ${input.text ?? ""}`, () => ({})),
    dialog: (_reader, input) => call(`dialog ${String(input.accept)}`, () => page(at)),
    read: () =>
      call("read", () => ({
        ...page(at),
        tree: `- link "Home" [ref=e1] (${at})`,
        truncated: false,
      })),
  };
};

const onTab = (personHolds: Effect.Effect<boolean> = Effect.succeed(false)): BatchTab => ({
  ref: tab,
  personHolds,
  page: (ref) => Effect.succeed({ ...page("https://shop.example/known"), tab: ref }),
  opened: Effect.succeed(null),
});

const end = Duration.toMillis(Duration.minutes(2));

it.effect("runs its steps in order, says each, and reads the page after the last", () =>
  Effect.gen(function* () {
    const calls: Array<string> = [];
    const done = yield* runBatch(
      tools(calls),
      ana,
      onTab(),
      [go("https://shop.example/"), click("aria-ref=e4", true), waitFor("Added")],
      end,
    );
    assert.deepStrictEqual(calls, [
      "navigate https://shop.example/",
      "click aria-ref=e4",
      "read",
      "wait Added",
      "read",
    ]);
    assert.deepStrictEqual(done.result.steps, [
      "1. navigate: at https://shop.example/",
      "2. click: done",
      "3. wait: done",
    ]);
    assert.deepStrictEqual(
      done.result.snapshots?.map((snapshot) => snapshot.after),
      [2],
    );
    assert.strictEqual(done.result.page.tree, '- link "Home" [ref=e1] (https://shop.example/)');
    assert.isUndefined(done.result.stopped);
    assert.deepStrictEqual(done.ran, { done: 3 });
  }),
);

it.effect("stops at the first step that fails, and runs nothing after it", () =>
  Effect.gen(function* () {
    const calls: Array<string> = [];
    const done = yield* runBatch(
      tools(calls, new Map([["click aria-ref=e9", "No element matches aria-ref=e9."]])),
      ana,
      onTab(),
      [go("https://shop.example/"), click("aria-ref=e9"), waitFor("Added"), click("aria-ref=e2")],
      end,
    );
    assert.deepStrictEqual(calls, ["navigate https://shop.example/", "click aria-ref=e9", "read"]);
    assert.strictEqual(done.result.steps[1], "2. click: failed. No element matches aria-ref=e9.");
    assert.include(done.result.stopped ?? "", "Step 2 of 4 failed");
    assert.include(done.result.stopped ?? "", "3 to 4");
    assert.deepStrictEqual(done.ran, { done: 1, stopped: "failed" });
  }),
);

it.effect("stops before a step once the person holds the tab", () =>
  Effect.gen(function* () {
    const calls: Array<string> = [];
    const holds = yield* Ref.make(false);
    const batchTools = tools(calls);
    const done = yield* runBatch(
      {
        ...batchTools,
        // The person takes the tab while the first step runs.
        navigate: (reader, input) =>
          Effect.tap(batchTools.navigate(reader, input), () => Ref.set(holds, true)),
      },
      ana,
      onTab(Ref.get(holds)),
      [go("https://shop.example/"), click("aria-ref=e4")],
      end,
    );
    assert.deepStrictEqual(calls, ["navigate https://shop.example/", "read"]);
    assert.deepStrictEqual(done.result.steps, ["1. navigate: at https://shop.example/"]);
    assert.include(done.result.stopped ?? "", "before step 2 of 2");
    assert.deepStrictEqual(done.ran, { done: 1, stopped: "person" });
  }),
);

it.effect("stops a step that outlasts the batch's time, and says it may have taken effect", () =>
  Effect.gen(function* () {
    const calls: Array<string> = [];
    const fiber = yield* runBatch(
      tools(calls, new Map(), new Set(["click aria-ref=e4"])),
      ana,
      onTab(),
      [go("https://shop.example/"), click("aria-ref=e4"), waitFor("Added")],
      end,
    ).pipe(Effect.forkChild);
    yield* Effect.yieldNow;
    yield* TestClock.adjust(Duration.millis(end));
    const done = yield* Fiber.join(fiber);
    assert.deepStrictEqual(calls, ["navigate https://shop.example/", "click aria-ref=e4", "read"]);
    assert.strictEqual(done.result.steps[1], "2. click: did not finish in time.");
    assert.include(done.result.stopped ?? "", "may or may not have taken effect");
    assert.deepStrictEqual(done.ran, { done: 1, stopped: "time" });
  }),
);

it.effect("starts no step without time left for it", () =>
  Effect.gen(function* () {
    const calls: Array<string> = [];
    const done = yield* runBatch(tools(calls), ana, onTab(), [go("https://shop.example/")], 1_000);
    assert.deepStrictEqual(calls, ["read"]);
    assert.deepStrictEqual(done.result.steps, []);
    assert.deepStrictEqual(done.ran, { done: 0, stopped: "time" });
  }),
);

it.effect("ends on the tab a step made the page open, whether or not steps were left", () =>
  Effect.gen(function* () {
    const checkout = BrowserTabRef.make("tab-checkout");
    const calls: Array<string> = [];
    const batchTools = tools(calls);
    const reads: Array<BrowserTabRef | undefined> = [];
    const opening: BatchTools = {
      ...batchTools,
      act: (reader, ref, action) =>
        Effect.map(batchTools.act(reader, ref, action), (done) => ({
          ...done,
          opened: { tab: checkout, url: "https://pay.example/", title: "Pay" },
        })),
      read: (reader, ref) => {
        reads.push(ref);
        return batchTools.read(reader, ref);
      },
    };
    const short = yield* runBatch(
      opening,
      ana,
      onTab(),
      [click("aria-ref=e4"), waitFor("Added"), click("aria-ref=e5")],
      end,
    );
    // Nothing after it ran: the steps left were planned for the page before.
    assert.deepStrictEqual(calls, ["click aria-ref=e4", "read"]);
    assert.deepStrictEqual(short.ran, { done: 1, stopped: "new-tab" });
    assert.include(short.result.stopped ?? "", "2 to 3");

    const whole = yield* runBatch(opening, ana, onTab(), [click("aria-ref=e4")], end);
    assert.deepStrictEqual(whole.ran, { done: 1 });
    assert.include(whole.result.notice ?? "", "now your current tab");
    assert.deepStrictEqual(reads, [checkout, checkout]);
  }),
);

it.effect(
  "stops at a step that asked for a window no tab has come of yet, on the page it was on",
  () =>
    Effect.gen(function* () {
      const calls: Array<string> = [];
      const batchTools = tools(calls);
      const done = yield* runBatch(
        {
          ...batchTools,
          act: (...input) => Effect.as(batchTools.act(...input), { opening: true }),
        },
        ana,
        onTab(),
        [go("https://shop.example/"), click("aria-ref=e4", true), waitFor("Thanks")],
        end,
      );
      // The page the step asked for is the one read at the end, once.
      assert.deepStrictEqual(calls, [
        "navigate https://shop.example/",
        "click aria-ref=e4",
        "read",
      ]);
      assert.deepStrictEqual(done.ran, { done: 2, stopped: "new-tab" });
      assert.include(done.result.stopped ?? "", "no tab has come of it yet");
      assert.strictEqual(done.result.page.url, "https://shop.example/");
    }),
);

it.effect("reads the tab the page opened when the step it came during failed", () =>
  Effect.gen(function* () {
    const pay = BrowserTabRef.make("tab-pay");
    const batchTools = tools([], new Map([["wait Thanks", "It did not come in time."]]));
    const reads: Array<BrowserTabRef | undefined> = [];
    const done = yield* runBatch(
      {
        ...batchTools,
        read: (reader, ref) => {
          reads.push(ref);
          return batchTools.read(reader, ref);
        },
      },
      ana,
      { ...onTab(), opened: Effect.succeed(pay) },
      [waitFor("Thanks"), click("aria-ref=e5")],
      end,
    );
    assert.deepStrictEqual(done.ran, { done: 0, stopped: "failed" });
    assert.deepStrictEqual(reads, [pay]);
    assert.include(done.result.notice ?? "", "now your current tab");
  }),
);

it.effect("reads the page it was on when the new tab closed before it was read", () =>
  Effect.gen(function* () {
    const batchTools = tools([]);
    const pay = BrowserTabRef.make("tab-pay");
    const reads: Array<BrowserTabRef> = [];
    const done = yield* runBatch(
      {
        ...batchTools,
        read: (reader, ref) => {
          reads.push(ref);
          return ref === pay
            ? Effect.fail(new BrowserToolRefused({ text: "No such tab." }))
            : batchTools.read(reader, ref);
        },
      },
      ana,
      {
        ...onTab(),
        page: () => Effect.succeed(page("https://shop.example/known")),
        opened: Effect.succeed(pay),
      },
      [waitFor("Thanks"), click("aria-ref=e5")],
      end,
    );
    assert.deepStrictEqual(reads, [pay, tab]);
    assert.deepStrictEqual(done.ran, { done: 1, stopped: "new-tab" });
    assert.include(done.result.stopped ?? "", "has closed since");
    assert.isUndefined(done.result.page.unread);
  }),
);

it.effect(
  "gives the page it knows, and why it could not read it, when the last read is refused",
  () =>
    Effect.gen(function* () {
      const calls: Array<string> = [];
      const done = yield* runBatch(
        tools(calls, new Map([["read", "The tab closed."]])),
        ana,
        onTab(),
        [go("https://shop.example/")],
        end,
      );
      assert.deepStrictEqual(done.result.page, {
        ...page("https://shop.example/known"),
        unread: "The tab closed.",
      });
      assert.deepStrictEqual(done.ran, { done: 1 });
    }),
);
