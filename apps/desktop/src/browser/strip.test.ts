// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { BrowserTabRef } from "@j3-bots/contracts";
import { makeStrip } from "./strip.ts";

const ref = (name: string) => BrowserTabRef.make(`tab_${name}`);
const one = ref("one");
const two = ref("two");
const three = ref("three");
const four = ref("four");

/** The strip with the person's tabs `names`, in that order. */
const withTabs = (...names: ReadonlyArray<string>) => {
  const strip = makeStrip(() => {});
  for (const name of names) strip.openedByPerson(ref(name), false, null);
  return strip;
};

const names = (strip: ReturnType<typeof makeStrip>) =>
  strip.order.map((each) => each.replace("tab_", ""));

describe("the tabs' order", () => {
  it("puts a dragged tab where it was let go", () => {
    const strip = withTabs("one", "two", "three");
    strip.move(one, 2);
    assert.deepStrictEqual(names(strip), ["two", "three", "one"]);
    strip.move(one, 0);
    assert.deepStrictEqual(names(strip), ["one", "two", "three"]);
  });

  it("keeps the pinned tabs first: pinning puts a tab after them, unpinning before the others", () => {
    const strip = withTabs("one", "two", "three", "four");
    strip.pin(three, true);
    assert.deepStrictEqual(names(strip), ["three", "one", "two", "four"]);
    strip.pin(one, true);
    assert.deepStrictEqual(names(strip), ["three", "one", "two", "four"]);
    strip.pin(three, false);
    assert.deepStrictEqual(names(strip), ["one", "three", "two", "four"]);
  });

  it("keeps a moved tab on its own side of the pinned tabs", () => {
    const strip = withTabs("one", "two", "three");
    strip.pin(one, true);
    strip.move(three, 0);
    assert.deepStrictEqual(names(strip), ["one", "three", "two"]);
    strip.move(one, 3);
    assert.deepStrictEqual(names(strip), ["one", "three", "two"]);
  });

  it("puts a tab a page opens beside it, after the pinned tabs, and leaves the front alone", () => {
    const strip = withTabs("one", "two");
    strip.put(one);
    strip.pin(one, true);
    strip.opened(ref("popup"), false, one);
    assert.deepStrictEqual(names(strip), ["one", "popup", "two"]);
    strip.opened(ref("beside"), false, two);
    assert.deepStrictEqual(names(strip), ["one", "popup", "two", "beside"]);
    assert.strictEqual(strip.front(), one);
  });

  it("places the person's new tab once, whichever of the browser and the command tells of it first", () => {
    const first = withTabs("one", "two");
    first.opened(ref("copy"), false, null);
    first.openedByPerson(ref("copy"), false, one);
    assert.deepStrictEqual(names(first), ["one", "copy", "two"]);

    const second = withTabs("one", "two");
    second.openedByPerson(ref("copy"), false, one);
    second.opened(ref("copy"), false, null);
    assert.deepStrictEqual(names(second), ["one", "copy", "two"]);
  });

  it("shows the next tab once the one in front closes, or the one before it when it was last", () => {
    const strip = withTabs("one", "two", "three");
    strip.put(two);
    assert.isTrue(strip.closed(two));
    assert.strictEqual(strip.front(), three);
    assert.isTrue(strip.closed(three));
    assert.strictEqual(strip.front(), one);
    assert.isFalse(strip.closed(four));
  });
});
