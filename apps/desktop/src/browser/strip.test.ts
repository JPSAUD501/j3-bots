// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { BrowserTabRef } from "@j3-bots/contracts";
import { BrowserWindowId } from "@j3-bots/desktop-bridge";
import { makeStrip, type Strip } from "./strip.ts";

const ref = (name: string) => BrowserTabRef.make(`tab_${name}`);
const one = ref("one");
const two = ref("two");
const three = ref("three");
const four = ref("four");

/** The strips, with no window yet. */
const empty = () => {
  let made = 0;
  return makeStrip(
    () => {},
    () => BrowserWindowId.make((made += 1)),
  );
};

/** A window of `strip` with the person's tabs `names`, in that order. */
const windowWith = (strip: Strip, ...names: ReadonlyArray<string>) => {
  const id = strip.newWindow();
  for (const name of names) strip.openedByPerson(ref(name), false, null, id);
  return id;
};

/** One window with the person's tabs `names`, in that order. */
const withTabs = (...names: ReadonlyArray<string>) => {
  const strip = empty();
  const id = windowWith(strip, ...names);
  return { strip, id };
};

const names = (tabs: ReadonlyArray<BrowserTabRef>) => tabs.map((each) => each.replace("tab_", ""));

describe("the tabs' order", () => {
  it("puts a dragged tab where it was let go", () => {
    const { strip, id } = withTabs("one", "two", "three");
    strip.move(one, 2);
    assert.deepStrictEqual(names(strip.order(id)), ["two", "three", "one"]);
    strip.move(one, 0);
    assert.deepStrictEqual(names(strip.order(id)), ["one", "two", "three"]);
  });

  it("keeps the pinned tabs first: pinning puts a tab after them, unpinning before the others", () => {
    const { strip, id } = withTabs("one", "two", "three", "four");
    strip.pin(three, true);
    assert.deepStrictEqual(names(strip.order(id)), ["three", "one", "two", "four"]);
    strip.pin(one, true);
    assert.deepStrictEqual(names(strip.order(id)), ["three", "one", "two", "four"]);
    strip.pin(three, false);
    assert.deepStrictEqual(names(strip.order(id)), ["one", "three", "two", "four"]);
  });

  it("keeps a moved tab on its own side of the pinned tabs", () => {
    const { strip, id } = withTabs("one", "two", "three");
    strip.pin(one, true);
    strip.move(three, 0);
    assert.deepStrictEqual(names(strip.order(id)), ["one", "three", "two"]);
    strip.move(one, 3);
    assert.deepStrictEqual(names(strip.order(id)), ["one", "three", "two"]);
  });

  it("puts a tab a page opens beside it, after the pinned tabs, and leaves the front alone", () => {
    const { strip, id } = withTabs("one", "two");
    strip.put(one);
    strip.pin(one, true);
    strip.opened(ref("popup"), false, one);
    assert.deepStrictEqual(names(strip.order(id)), ["one", "popup", "two"]);
    strip.opened(ref("beside"), false, two);
    assert.deepStrictEqual(names(strip.order(id)), ["one", "popup", "two", "beside"]);
    assert.strictEqual(strip.front(id), one);
  });

  it("places the person's new tab once, whichever of the browser and the command tells of it first", () => {
    const first = withTabs("one", "two");
    first.strip.opened(ref("copy"), false, null);
    first.strip.openedByPerson(ref("copy"), false, one, first.id);
    assert.deepStrictEqual(names(first.strip.order(first.id)), ["one", "copy", "two"]);

    const second = withTabs("one", "two");
    second.strip.openedByPerson(ref("copy"), false, one, second.id);
    second.strip.opened(ref("copy"), false, null);
    assert.deepStrictEqual(names(second.strip.order(second.id)), ["one", "copy", "two"]);
  });

  it("shows the next tab once the one in front closes, or the one before it when it was last", () => {
    const { strip, id } = withTabs("one", "two", "three");
    strip.put(two);
    assert.deepStrictEqual(strip.closed(two), { window: id, wasFront: true });
    assert.strictEqual(strip.front(id), three);
    assert.deepStrictEqual(strip.closed(three), { window: id, wasFront: true });
    assert.strictEqual(strip.front(id), one);
    assert.isNull(strip.closed(four));
  });
});

describe("the browser's windows", () => {
  it("keeps each window's tabs and front apart, and lists every tab window by window", () => {
    const strip = empty();
    const first = windowWith(strip, "one", "two");
    const second = windowWith(strip, "three", "four");
    strip.put(two);
    strip.put(four);
    assert.deepStrictEqual(names(strip.all()), ["one", "two", "three", "four"]);
    assert.strictEqual(strip.front(first), two);
    assert.strictEqual(strip.front(second), four);
    assert.strictEqual(strip.windowOf(three), second);
  });

  it("puts a bot's new tab in the window used last, and a page's beside its opener in the opener's", () => {
    const strip = empty();
    const first = windowWith(strip, "one");
    const second = windowWith(strip, "two");
    strip.used(first);
    strip.opened(ref("bot"), false, null);
    assert.deepStrictEqual(names(strip.order(first)), ["one", "bot"]);
    strip.opened(ref("popup"), false, two);
    assert.deepStrictEqual(names(strip.order(second)), ["two", "popup"]);
    // Neither takes the front from the tab the person has there.
    assert.strictEqual(strip.front(first), one);
    assert.strictEqual(strip.front(second), two);
  });

  it("opens a window for a bot's tab when there is none", () => {
    const strip = empty();
    strip.opened(one, false, null);
    const [only] = strip.windows();
    assert.isDefined(only);
    assert.strictEqual(strip.front(only), one);
  });

  it("moves a tab to another window in front there, the window it left showing its neighbour", () => {
    const strip = empty();
    const first = windowWith(strip, "one", "two", "three");
    const second = windowWith(strip, "four");
    strip.put(two);
    strip.moveTo(two, second, 0);
    assert.deepStrictEqual(names(strip.order(first)), ["one", "three"]);
    assert.strictEqual(strip.front(first), three);
    assert.deepStrictEqual(names(strip.order(second)), ["two", "four"]);
    assert.strictEqual(strip.front(second), two);
    assert.strictEqual(strip.windowOf(two), second);
  });

  it("moves a tab to a new window of its own, and makes none for a tab it does not hold", () => {
    const strip = empty();
    const first = windowWith(strip, "one", "two");
    strip.moveTo(two, null, null);
    const [, made] = strip.windows();
    assert.isDefined(made);
    assert.deepStrictEqual(names(strip.order(made)), ["two"]);
    assert.strictEqual(strip.front(made), two);
    assert.deepStrictEqual(names(strip.order(first)), ["one"]);
    strip.moveTo(ref("gone"), null, null);
    assert.deepStrictEqual(strip.windows(), [first, made]);
  });

  it("keeps a moved pinned tab pinned, first in the window it goes to", () => {
    const strip = empty();
    windowWith(strip, "one", "two");
    const second = windowWith(strip, "three");
    strip.pin(one, true);
    strip.moveTo(one, second, null);
    assert.deepStrictEqual(names(strip.order(second)), ["one", "three"]);
    assert.isTrue(strip.at(one)?.pinned);
  });

  it("forgets a window once its last tab closes or leaves it", () => {
    const strip = empty();
    windowWith(strip, "one");
    const second = windowWith(strip, "two");
    strip.moveTo(one, second, null);
    assert.deepStrictEqual(strip.windows(), [second]);
    strip.closed(two);
    strip.closed(one);
    assert.deepStrictEqual(strip.windows(), []);
  });

  it("keeps the person's new tab in the window used last when the one asked for is gone", () => {
    const strip = empty();
    const kept = windowWith(strip, "one");
    const gone = strip.newWindow();
    strip.dropEmpty(gone);
    strip.openedByPerson(two, false, null, gone);
    assert.deepStrictEqual(names(strip.order(kept)), ["one", "two"]);
  });

  it("orders the windows by use, the one used last first", () => {
    const strip = empty();
    const first = windowWith(strip, "one");
    const second = windowWith(strip, "two");
    assert.deepStrictEqual(strip.byUse(), [second, first]);
    strip.used(first);
    assert.deepStrictEqual(strip.byUse(), [first, second]);
    assert.strictEqual(strip.lastUsed(), first);
  });
});
