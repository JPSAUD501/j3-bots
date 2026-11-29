// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { BrowserTabRef } from "@j3-bots/contracts";
import type { BrowserPlace } from "@j3-bots/desktop-bridge";
import { makePlaces } from "./places.ts";

const ref = (name: string) => BrowserTabRef.make(`tab_${name}`);
const one = ref("one");
const two = ref("two");
const three = ref("three");
const four = ref("four");

/** The places with the person's tabs `names` beside the conversation, in that order. */
const withTabs = (...names: ReadonlyArray<string>) => {
  const places = makePlaces(() => {});
  for (const name of names) places.openedInPlace(ref(name), false, "panel", null);
  return places;
};

const names = (places: ReturnType<typeof makePlaces>, place: BrowserPlace = "panel") =>
  places.inPlace(place).map((each) => each.replace("tab_", ""));

describe("the tabs' order", () => {
  it("puts a dragged tab where it was let go", () => {
    const places = withTabs("one", "two", "three");
    places.move(one, "panel", 2);
    assert.deepStrictEqual(names(places), ["two", "three", "one"]);
    places.move(one, "panel", 0);
    assert.deepStrictEqual(names(places), ["one", "two", "three"]);
  });

  it("sends a tab to the other place in front there, and shows the next where it left", () => {
    const places = withTabs("one", "two", "three");
    places.put(two, "panel", true);
    places.openedInPlace(four, false, "window", null);
    places.put(four, "window", true);
    places.move(two, "window", 0);
    assert.deepStrictEqual(names(places), ["one", "three"]);
    assert.deepStrictEqual(names(places, "window"), ["two", "four"]);
    assert.strictEqual(places.front.window, two);
    assert.strictEqual(places.front.panel, three);
  });

  it("keeps the pinned tabs first: pinning puts a tab after them, unpinning before the others", () => {
    const places = withTabs("one", "two", "three", "four");
    places.pin(three, true);
    assert.deepStrictEqual(names(places), ["three", "one", "two", "four"]);
    places.pin(one, true);
    assert.deepStrictEqual(names(places), ["three", "one", "two", "four"]);
    places.pin(three, false);
    assert.deepStrictEqual(names(places), ["one", "three", "two", "four"]);
  });

  it("keeps a moved tab on its own side of the pinned tabs", () => {
    const places = withTabs("one", "two", "three");
    places.pin(one, true);
    places.move(three, "panel", 0);
    assert.deepStrictEqual(names(places), ["one", "three", "two"]);
    places.move(one, "panel", 3);
    assert.deepStrictEqual(names(places), ["one", "three", "two"]);
  });

  it("brings a tab back from the other place where it was, as near as the tabs there allow", () => {
    const places = withTabs("one", "two", "three", "four");
    places.put(one, "window", true);
    assert.deepStrictEqual(names(places, "window"), ["one"]);
    places.put(one, "panel", true);
    assert.deepStrictEqual(names(places), ["one", "two", "three", "four"]);
    // After the tab it followed, wherever that went since.
    places.put(three, "window", true);
    places.move(two, "panel", 2);
    places.put(three, "panel", true);
    assert.deepStrictEqual(names(places), ["one", "four", "two", "three"]);
    // That tab gone, after the one before it.
    places.put(two, "window", true);
    places.closed(four);
    places.put(two, "panel", true);
    assert.deepStrictEqual(names(places), ["one", "two", "three"]);
  });

  it("brings neighbouring tabs back in their order, whichever comes back first", () => {
    for (const first of [two, three]) {
      const places = withTabs("one", "two", "three", "four");
      places.put(two, "window", true);
      places.put(three, "window", true);
      places.put(first, "panel", true);
      places.put(first === two ? three : two, "panel", true);
      assert.deepStrictEqual(names(places), ["one", "two", "three", "four"]);
    }
  });

  it("brings the window's tabs back where they were as the window closes", () => {
    const places = withTabs("one", "two", "three");
    places.put(two, "window", true);
    places.put(three, "window", true);
    places.openedInPlace(four, false, "window", null);
    places.windowClosed();
    assert.deepStrictEqual(names(places), ["one", "two", "three", "four"]);
  });

  it("keeps the pinned tabs of the window first as they come beside the conversation", () => {
    const places = withTabs("one", "two");
    const pinned = ref("pinned");
    places.openedInPlace(pinned, false, "window", null);
    places.pin(pinned, true);
    places.windowClosed();
    assert.deepStrictEqual(names(places), ["pinned", "one", "two"]);
  });

  it("puts a tab a page opens beside it, after the pinned tabs, and leaves the front alone", () => {
    const places = withTabs("one", "two");
    places.put(one, "panel", true);
    places.pin(one, true);
    places.opened(ref("popup"), false, one);
    assert.deepStrictEqual(names(places), ["one", "popup", "two"]);
    places.opened(ref("beside"), false, two);
    assert.deepStrictEqual(names(places), ["one", "popup", "two", "beside"]);
    assert.strictEqual(places.front.panel, one);
  });

  it("places the person's new tab once, whichever of the browser and the command tells of it first", () => {
    const first = withTabs("one");
    first.opened(ref("new"), false, null);
    first.openedInPlace(ref("new"), false, "window", null);
    assert.deepStrictEqual([names(first), names(first, "window")], [["one"], ["new"]]);

    const beside = withTabs("one", "two");
    beside.opened(ref("copy"), false, null);
    beside.openedInPlace(ref("copy"), false, "panel", one);
    assert.deepStrictEqual(names(beside), ["one", "copy", "two"]);

    const second = withTabs("one");
    second.openedInPlace(ref("new"), false, "window", null);
    second.opened(ref("new"), false, null);
    assert.deepStrictEqual([names(second), names(second, "window")], [["one"], ["new"]]);
  });
});
