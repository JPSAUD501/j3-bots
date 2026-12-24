// SPDX-License-Identifier: AGPL-3.0-or-later
import { BrowserTabRef } from "@j3-bots/contracts";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import * as TestClock from "effect/testing/TestClock";
import { type AwakeTab, sleepUnused } from "./sleep.ts";

const tab = (name: string, now: Partial<AwakeTab> = {}): AwakeTab => ({
  ref: BrowserTabRef.make(name),
  inFront: false,
  inUse: false,
  audible: false,
  needed: false,
  tells: false,
  ...now,
});

/** A browser with `open`, whose tabs that sleep are listed as they do; `low` says whether memory is. */
const browserOf = (open: ReadonlyArray<AwakeTab>, low: (slept: number) => boolean) => {
  const slept: Array<string> = [];
  const browser: {
    open: ReadonlyArray<AwakeTab>;
    readonly slept: ReadonlyArray<string>;
    readonly run: Effect.Effect<unknown, never, Scope.Scope>;
  } = {
    open,
    slept,
    run: Effect.forkScoped(
      sleepUnused({
        tabs: () => browser.open.map(({ ref }) => ref),
        tab: (ref) => browser.open.find((each) => each.ref === ref) ?? null,
        memoryLow: () => low(slept.length),
        sleep: (ref, may) =>
          Effect.sync(() => {
            if (!may()) return false;
            browser.open = browser.open.filter((each) => each.ref !== ref);
            slept.push(ref);
            return true;
          }),
      }),
    ),
  };
  return browser;
};

it.effect("a tab sleeps four hours after it was last in front, but not one that is needed", () =>
  Effect.gen(function* () {
    const browser = browserOf(
      [
        tab("unused"),
        tab("front", { inFront: true }),
        tab("form", { needed: true }),
        tab("mail", { tells: true }),
      ],
      () => false,
    );
    yield* browser.run;
    yield* TestClock.adjust("3 hours");
    // Seen again, the wait starts over.
    browser.open = browser.open.map((each) =>
      each.ref === "unused" ? { ...each, inFront: true } : each,
    );
    yield* TestClock.adjust("1 minute");
    browser.open = browser.open.map((each) =>
      each.ref === "unused" ? { ...each, inFront: false } : each,
    );
    yield* TestClock.adjust("239 minutes");
    assert.deepStrictEqual(browser.slept, []);
    yield* TestClock.adjust("1 minute");
    assert.deepStrictEqual(browser.slept, ["unused"]);
  }),
);

it.effect("a tab someone used from another screen waits from when they left it", () =>
  Effect.gen(function* () {
    const browser = browserOf([tab("watched", { inUse: true })], () => false);
    yield* browser.run;
    yield* TestClock.adjust("5 hours");
    browser.open = [tab("watched")];
    yield* TestClock.adjust("239 minutes");
    assert.deepStrictEqual(browser.slept, []);
    yield* TestClock.adjust("1 minute");
    assert.deepStrictEqual(browser.slept, ["watched"]);
  }),
);

it.effect("a page that objects to going is asked again only after another whole wait", () =>
  Effect.gen(function* () {
    let asked = 0;
    yield* Effect.forkScoped(
      sleepUnused({
        tabs: () => [BrowserTabRef.make("editor")],
        tab: () => tab("editor"),
        memoryLow: () => false,
        sleep: () =>
          Effect.sync(() => {
            asked += 1;
            return false;
          }),
      }),
    );
    yield* TestClock.adjust("7 hours");
    assert.strictEqual(asked, 1);
    yield* TestClock.adjust("1 hour");
    assert.strictEqual(asked, 2);
  }),
);

it.effect("when memory is low, the tabs unseen longest sleep first, only until it is not", () =>
  Effect.gen(function* () {
    let low = false;
    const browser = browserOf(
      [
        tab("recent", { inFront: true }),
        tab("oldest", { tells: true }),
        tab("song", { audible: true }),
        tab("older", { inFront: true }),
      ],
      (slept) => low && slept < 2,
    );
    yield* browser.run;
    yield* TestClock.adjust("5 minutes");
    browser.open = browser.open.map((each) =>
      each.ref === "older" ? { ...each, inFront: false } : each,
    );
    yield* TestClock.adjust("5 minutes");
    browser.open = browser.open.map((each) => ({ ...each, inFront: false }));
    yield* TestClock.adjust("12 minutes");
    low = true;
    yield* TestClock.adjust("2 minutes");
    assert.deepStrictEqual(browser.slept, ["oldest", "older"]);
  }),
);
