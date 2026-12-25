// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { BrowserTabRef, SavedTabGroupId } from "@j3-bots/contracts";
import { BrowserAppId, BrowserWindowId } from "@j3-bots/desktop-bridge";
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
  const id = strip.newWindow("shared");
  for (const name of names) strip.openedByPerson(ref(name), "shared", null, id);
  return id;
};

/** One window with the person's tabs `names`, in that order. */
const withTabs = (...names: ReadonlyArray<string>) => {
  const strip = empty();
  const id = windowWith(strip, ...names);
  return { strip, id };
};

const names = (tabs: ReadonlyArray<BrowserTabRef>) => tabs.map((each) => each.replace("tab_", ""));

/** Each tab of `id` by name, with the title of its group, as `name:group`. */
const grouped = (strip: Strip, id: BrowserWindowId) =>
  strip.order(id).map((each) => {
    const group = strip.at(each)?.group ?? null;
    const title = group === null ? null : (strip.groupAt(group)?.title ?? "?");
    return title === null ? each.replace("tab_", "") : `${each.replace("tab_", "")}:${title}`;
  });

/** A new group of `tabs`, named `title`, made as the tab menu makes it. */
const groupOf = (strip: Strip, title: string, ...tabs: ReadonlyArray<BrowserTabRef>) => {
  const [first, ...rest] = tabs;
  const id = first === undefined ? null : strip.group(first, null);
  if (id === null) return assert.fail("no group was made");
  strip.editGroup(id, { title });
  for (const each of rest) strip.group(each, id);
  return id;
};

describe("the tabs' order", () => {
  it("puts a dragged tab where it was let go", () => {
    const { strip, id } = withTabs("one", "two", "three");
    strip.move(one, 2, null);
    assert.deepStrictEqual(names(strip.order(id)), ["two", "three", "one"]);
    strip.move(one, 0, null);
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
    strip.move(three, 0, null);
    assert.deepStrictEqual(names(strip.order(id)), ["one", "three", "two"]);
    strip.move(one, 3, null);
    assert.deepStrictEqual(names(strip.order(id)), ["one", "three", "two"]);
  });

  it("puts a tab a page opens beside it, after the pinned tabs, and leaves the front alone", () => {
    const { strip, id } = withTabs("one", "two");
    strip.put(one);
    strip.pin(one, true);
    strip.opened(ref("popup"), "shared", one);
    assert.deepStrictEqual(names(strip.order(id)), ["one", "popup", "two"]);
    strip.opened(ref("beside"), "shared", two);
    assert.deepStrictEqual(names(strip.order(id)), ["one", "popup", "two", "beside"]);
    assert.strictEqual(strip.front(id), one);
  });

  it("places the person's new tab once, whichever of the browser and the command tells of it first", () => {
    const first = withTabs("one", "two");
    first.strip.opened(ref("copy"), "shared", null);
    first.strip.openedByPerson(ref("copy"), "shared", one, first.id);
    assert.deepStrictEqual(names(first.strip.order(first.id)), ["one", "copy", "two"]);

    const second = withTabs("one", "two");
    second.strip.openedByPerson(ref("copy"), "shared", one, second.id);
    second.strip.opened(ref("copy"), "shared", null);
    assert.deepStrictEqual(names(second.strip.order(second.id)), ["one", "copy", "two"]);
  });

  it("shows the next tab once the one in front closes, or the one before it when it was last", () => {
    const { strip, id } = withTabs("one", "two", "three");
    strip.put(two);
    assert.deepStrictEqual(strip.closed(two, null), { window: id, wasFront: true });
    assert.strictEqual(strip.front(id), three);
    assert.deepStrictEqual(strip.closed(three, null), { window: id, wasFront: true });
    assert.strictEqual(strip.front(id), one);
    assert.isNull(strip.closed(four, null));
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
    strip.opened(ref("bot"), "shared", null);
    assert.deepStrictEqual(names(strip.order(first)), ["one", "bot"]);
    strip.opened(ref("popup"), "shared", two);
    assert.deepStrictEqual(names(strip.order(second)), ["two", "popup"]);
    // Neither takes the front from the tab the person has there.
    assert.strictEqual(strip.front(first), one);
    assert.strictEqual(strip.front(second), two);
  });

  it("opens a window for a bot's tab when there is none", () => {
    const strip = empty();
    strip.opened(one, "shared", null);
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
    strip.closed(two, null);
    strip.closed(one, null);
    assert.deepStrictEqual(strip.windows(), []);
  });

  it("moves tabs dragged together to another window in their order, out of their groups, selected there", () => {
    const strip = empty();
    const first = windowWith(strip, "one", "two", "three");
    const second = windowWith(strip, "four");
    groupOf(strip, "trip", two, three);
    strip.pin(one, true);
    assert.strictEqual(strip.moveTabs([one, three], second, 0, three), second);
    // The pinned tab stays pinned, first; the other goes after it, before the tab there.
    assert.deepStrictEqual(grouped(strip, second), ["one", "three", "four"]);
    assert.deepStrictEqual(grouped(strip, first), ["two:trip"]);
    assert.strictEqual(strip.front(second), three);
    assert.deepStrictEqual(names(strip.selected(second)), ["one", "three"]);
    // To a new window, they make one of their kind.
    const torn = strip.moveTabs([one, three], null, null, one);
    assert.isNotNull(torn);
    if (torn !== null) assert.deepStrictEqual(names(strip.order(torn)), ["one", "three"]);
    assert.deepStrictEqual(strip.windows(), [first, second, torn]);
  });

  it("keeps the window a drag's pointer is held in while every tab leaves it, until the drag ends", () => {
    const strip = empty();
    const first = windowWith(strip, "one");
    const second = windowWith(strip, "two");
    strip.hold(first);
    strip.moveTo(one, second, null);
    assert.deepStrictEqual(strip.windows(), [first, second]);
    // Dragged back out, the tab goes into it again.
    strip.moveTabs([one], first, 0, one);
    assert.deepStrictEqual(names(strip.order(first)), ["one"]);
    strip.moveTo(one, second, null);
    strip.hold(null);
    assert.deepStrictEqual(strip.windows(), [second]);
  });

  it("keeps the person's new tab in the window used last when the one asked for is gone", () => {
    const strip = empty();
    const kept = windowWith(strip, "one");
    const gone = strip.newWindow("shared");
    strip.dropEmpty(gone);
    strip.openedByPerson(two, "shared", null, gone);
    assert.deepStrictEqual(names(strip.order(kept)), ["one", "two"]);
  });

  it("orders the windows by use, the one used last first", () => {
    const strip = empty();
    const first = windowWith(strip, "one");
    const second = windowWith(strip, "two");
    assert.deepStrictEqual(strip.byUse(), [second, first]);
    strip.used(first);
    assert.deepStrictEqual(strip.byUse(), [first, second]);
    assert.strictEqual(strip.lastUsed("shared"), first);
  });
});

describe("private windows", () => {
  it("keeps each tab in windows of its own kind, wherever it is asked for", () => {
    const strip = empty();
    const shared = windowWith(strip, "one");
    const hidden = strip.newWindow("private");
    strip.openedByPerson(two, "private", null, hidden);
    // A bot's tab, and the person's shared one asked for in the private window, go to the shared.
    strip.opened(three, "shared", null);
    strip.openedByPerson(four, "shared", null, hidden);
    assert.deepStrictEqual(names(strip.order(shared)), ["one", "three", "four"]);
    assert.deepStrictEqual(names(strip.order(hidden)), ["two"]);
    assert.strictEqual(strip.lastUsed("shared"), shared);
    assert.strictEqual(strip.lastUsed("private"), hidden);
    // Neither kind of window takes the other's tab; torn off, a tab gets a window of its kind.
    strip.moveTo(one, hidden, null);
    strip.moveTo(two, shared, null);
    assert.deepStrictEqual(names(strip.order(hidden)), ["two"]);
    assert.isNull(strip.moveTabs([one], hidden, null, one));
    assert.deepStrictEqual(names(strip.order(hidden)), ["two"]);
    strip.moveTo(one, null, null);
    const torn = strip.windowOf(one);
    assert.isDefined(torn);
    if (torn !== undefined) assert.strictEqual(strip.kindOf(torn), "shared");
  });

  it("opens closed tabs again in their kind's windows, and forgets the private ones with the last private window", () => {
    const strip = empty();
    windowWith(strip, "one");
    const first = strip.newWindow("private");
    strip.openedByPerson(two, "private", null, first);
    const second = strip.newWindow("private");
    strip.openedByPerson(three, "private", null, second);
    strip.openedByPerson(four, "private", null, second);
    strip.navigated(two, "https://two.example/");
    strip.navigated(three, "https://three.example/");
    strip.closed(two, null);
    strip.closed(three, null);
    assert.deepStrictEqual(strip.recentlyClosed("shared"), []);
    const last = strip.reopen("private", null);
    assert.strictEqual(last?.kind === "tab" ? last.tab.url : undefined, "https://three.example/");
    // The last private window's last tab closes: what was closed in them is gone too.
    strip.closed(four, null);
    assert.deepStrictEqual(strip.recentlyClosed("private"), []);
    assert.isNull(strip.lastUsed("private"));
  });
});

describe("the tabs selected", () => {
  const five = ref("five");

  it("selects with Ctrl a tab in and out, the nearest selected coming in front, and keeps one", () => {
    const { strip, id } = withTabs("one", "two", "three", "four");
    strip.put(one);
    strip.select(three, "toggle");
    strip.select(four, "toggle");
    assert.deepStrictEqual(names(strip.selected(id)), ["one", "three", "four"]);
    assert.strictEqual(strip.front(id), four);
    strip.select(four, "toggle");
    assert.deepStrictEqual(names(strip.selected(id)), ["one", "three"]);
    assert.strictEqual(strip.front(id), three);
    strip.select(one, "toggle");
    strip.select(three, "toggle");
    assert.deepStrictEqual(names(strip.selected(id)), ["three"]);
  });

  it("selects with Shift the tabs from the last one clicked, and none a collapsed group hides", () => {
    const { strip, id } = withTabs("one", "two", "three", "four", "five");
    const hidden = groupOf(strip, "Hidden", three);
    strip.put(one);
    strip.editGroup(hidden, { collapsed: true });
    strip.select(five, "range");
    assert.deepStrictEqual(names(strip.selected(id)), ["one", "two", "four", "five"]);
    // From the same tab again, the other way.
    strip.select(two, "range");
    assert.deepStrictEqual(names(strip.selected(id)), ["one", "two"]);
  });

  it("selects a tab alone once it comes in front otherwise, as by a click or a key", () => {
    const { strip, id } = withTabs("one", "two", "three");
    strip.put(one);
    strip.select(two, "toggle");
    strip.select(one, "keep");
    assert.deepStrictEqual(names(strip.selected(id)), ["one", "two"]);
    strip.put(three);
    assert.deepStrictEqual(names(strip.selected(id)), ["three"]);
    strip.select(two, "toggle");
    strip.closed(two, null);
    assert.deepStrictEqual(names(strip.selected(id)), ["three"]);
  });

  it("takes the tabs selected along with one dragged, beside it in their order, into its group", () => {
    const { strip, id } = withTabs("one", "two", "three", "four", "five");
    groupOf(strip, "Trip", four, five);
    strip.put(one);
    strip.select(three, "toggle");
    // Three, dragged between four and five, joins the group with one.
    strip.move(three, 3, strip.at(four)?.group ?? null);
    assert.deepStrictEqual(grouped(strip, id), [
      "two",
      "four:Trip",
      "one:Trip",
      "three:Trip",
      "five:Trip",
    ]);
    assert.deepStrictEqual(names(strip.selected(id)), ["one", "three"]);
    assert.strictEqual(strip.front(id), three);
  });
});

describe("groups of tabs", () => {
  it("keeps a group's tabs together, each tab added going last of it", () => {
    const { strip, id } = withTabs("one", "two", "three", "four");
    groupOf(strip, "trip", two, four);
    assert.deepStrictEqual(grouped(strip, id), ["one", "two:trip", "four:trip", "three"]);
  });

  it("gives each new group a color no other group has", () => {
    const { strip } = withTabs("one", "two", "three");
    const colors = [one, two, three].map((each) => {
      const group = strip.group(each, null);
      return group === null ? null : strip.groupAt(group)?.color;
    });
    assert.strictEqual(new Set(colors).size, 3);
  });

  it("puts a tab dropped into a group in it, and one dragged past its edge out of it", () => {
    const { strip, id } = withTabs("one", "two", "three", "four");
    const trip = groupOf(strip, "trip", two, three);
    strip.move(four, 2, trip);
    assert.deepStrictEqual(grouped(strip, id), ["one", "two:trip", "four:trip", "three:trip"]);
    strip.move(two, 0, null);
    assert.deepStrictEqual(grouped(strip, id), ["two", "one", "four:trip", "three:trip"]);
  });

  it("never splits a group: a tab of none dropped inside one goes after it", () => {
    const { strip, id } = withTabs("one", "two", "three", "four");
    groupOf(strip, "trip", one, two, three);
    strip.move(four, 1, null);
    assert.deepStrictEqual(grouped(strip, id), ["one:trip", "two:trip", "three:trip", "four"]);
  });

  it("takes a tab out beside its group, and ends the group with its last tab", () => {
    const { strip, id } = withTabs("one", "two", "three");
    const trip = groupOf(strip, "trip", one, two);
    strip.ungroup(one);
    assert.deepStrictEqual(grouped(strip, id), ["one", "two:trip", "three"]);
    strip.ungroup(two);
    assert.deepStrictEqual(grouped(strip, id), ["one", "two", "three"]);
    assert.isUndefined(strip.groupAt(trip));
    assert.lengthOf(strip.groups(id), 0);
  });

  it("puts a tab opened from a grouped tab in its group, beside it", () => {
    const { strip, id } = withTabs("one", "two");
    groupOf(strip, "trip", one);
    strip.opened(ref("link"), "shared", one);
    assert.deepStrictEqual(grouped(strip, id), ["one:trip", "link:trip", "two"]);
  });

  it("puts a bot's tabs for a task in a group of that name, in the bot's color", () => {
    const { strip, id } = withTabs("one", "two");
    strip.opened(ref("flights"), "shared", null);
    strip.joinNamed(ref("flights"), { name: "Trip to Lisbon", color: "teal" });
    strip.opened(ref("hotels"), "shared", null);
    strip.opened(ref("news"), "shared", null);
    strip.joinNamed(ref("hotels"), { name: "Trip to Lisbon", color: "teal" });
    assert.deepStrictEqual(grouped(strip, id), [
      "one",
      "two",
      "flights:Trip to Lisbon",
      "hotels:Trip to Lisbon",
      "news",
    ]);
    const group = strip.at(ref("flights"))?.group ?? null;
    assert.strictEqual(group === null ? null : strip.groupAt(group)?.color, "teal");
  });

  it("puts a bot's tab in the person's group of the task's name, and a group with no color given in the next free one", () => {
    const { strip, id } = withTabs("one", "two");
    const trip = groupOf(strip, "trip", one);
    strip.opened(ref("bot"), "shared", null);
    strip.joinNamed(ref("bot"), { name: "trip" });
    assert.deepStrictEqual(grouped(strip, id), ["one:trip", "bot:trip", "two"]);
    strip.opened(ref("other"), "shared", null);
    strip.joinNamed(ref("other"), { name: "Quotes" });
    const quotes = strip.at(ref("other"))?.group ?? null;
    assert.notStrictEqual(
      quotes === null ? null : strip.groupAt(quotes)?.color,
      strip.groupAt(trip)?.color,
    );
  });

  it("matches a group's name as a person reads it, whatever its case and accents", () => {
    const { strip, id } = withTabs("one", "two");
    groupOf(strip, "Café", one);
    strip.opened(ref("bot"), "shared", null);
    strip.joinNamed(ref("bot"), { name: "cafe" });
    assert.deepStrictEqual(grouped(strip, id), ["one:Café", "bot:Café", "two"]);
  });

  it("names a bot's group in its tab's window alone", () => {
    const { strip } = withTabs("one");
    const trip = groupOf(strip, "trip", one);
    const other = windowWith(strip, "three");
    strip.opened(ref("away"), "shared", three);
    strip.joinNamed(ref("away"), { name: "trip" });
    assert.deepStrictEqual(grouped(strip, other), ["three", "away:trip"]);
    assert.notStrictEqual(strip.at(ref("away"))?.group, trip);
  });

  it("takes a pinned tab out of its group", () => {
    const { strip, id } = withTabs("one", "two", "three");
    groupOf(strip, "trip", two, three);
    strip.pin(three, true);
    assert.deepStrictEqual(grouped(strip, id), ["three", "one", "two:trip"]);
  });

  it("gives the front to the next tab outside a group it collapses, and opens it to show one of its tabs", () => {
    const { strip, id } = withTabs("one", "two", "three");
    const trip = groupOf(strip, "trip", one, two);
    strip.put(two);
    assert.isTrue(strip.editGroup(trip, { collapsed: true }));
    assert.strictEqual(strip.front(id), three);
    assert.isTrue(strip.groupAt(trip)?.collapsed);
    strip.put(one);
    assert.isFalse(strip.groupAt(trip)?.collapsed);
  });

  it("does not collapse a group holding the front tab when no other tab is shown", () => {
    const { strip } = withTabs("one", "two");
    const trip = groupOf(strip, "trip", one, two);
    strip.put(one);
    assert.isFalse(strip.editGroup(trip, { collapsed: true }));
    assert.isFalse(strip.groupAt(trip)?.collapsed);
  });

  it("brings in front, as the front tab closes, the next tab not hidden in a collapsed group", () => {
    const { strip, id } = withTabs("one", "two", "three", "four");
    const trip = groupOf(strip, "trip", two, three);
    strip.editGroup(trip, { collapsed: true });
    strip.put(one);
    strip.closed(one, null);
    assert.strictEqual(strip.front(id), four);
    assert.isTrue(strip.groupAt(trip)?.collapsed);
  });

  it("closes a group up behind the last of its tabs to close", () => {
    const { strip } = withTabs("one", "two");
    const trip = groupOf(strip, "trip", two);
    strip.closed(two, null);
    assert.isUndefined(strip.groupAt(trip));
  });

  it("ends a group, its tabs staying where they are", () => {
    const { strip, id } = withTabs("one", "two", "three");
    const trip = groupOf(strip, "trip", one, two);
    strip.dissolve(trip);
    assert.deepStrictEqual(grouped(strip, id), ["one", "two", "three"]);
    assert.lengthOf(strip.groups(id), 0);
  });

  it("opens the last run's tabs in their groups again, as they were kept", () => {
    const { strip, id } = withTabs("one", "two", "three");
    const kept = {
      id: "kept-group",
      title: "trip",
      color: "teal",
      collapsed: true,
      saved: null,
    } as const;
    strip.join(one, kept);
    strip.join(three, kept);
    assert.deepStrictEqual(grouped(strip, id), ["one:trip", "three:trip", "two"]);
    assert.deepStrictEqual(strip.groups(id), [kept]);
    // The first tab, in front as it opened, gave the front to one the collapsed group leaves shown.
    assert.strictEqual(strip.front(id), two);
  });

  it("opens a collapsed group again rather than hide the only tab to show in it", () => {
    const { strip, id } = withTabs("one");
    strip.join(one, {
      id: "kept-group",
      title: "trip",
      color: "teal",
      collapsed: true,
      saved: null,
    });
    assert.strictEqual(strip.front(id), one);
    assert.isFalse(strip.groupAt("kept-group")?.collapsed);
  });

  it("opens a collapsed group the tab in front is added to", () => {
    const { strip, id } = withTabs("one", "two", "three");
    const trip = groupOf(strip, "trip", one);
    strip.put(three);
    strip.editGroup(trip, { collapsed: true });
    strip.group(three, trip);
    assert.strictEqual(strip.front(id), three);
    assert.isFalse(strip.groupAt(trip)?.collapsed);
  });

  it("keeps a group the last run kept in one window out of another a file names it in", () => {
    const { strip, id } = withTabs("one", "two");
    const other = windowWith(strip, "three");
    const kept = {
      id: "kept-group",
      title: "trip",
      color: "teal",
      collapsed: false,
      saved: null,
    } as const;
    strip.join(one, kept);
    strip.join(three, kept);
    assert.deepStrictEqual(grouped(strip, id), ["one:trip", "two"]);
    assert.deepStrictEqual(grouped(strip, other), ["three"]);
    assert.deepStrictEqual(strip.tabsOf("kept-group"), [one]);
  });

  it("keeps a group in its window: a tab moved to another leaves it, and joins none there", () => {
    const { strip, id } = withTabs("one", "two");
    const other = windowWith(strip, "three");
    const trip = groupOf(strip, "trip", one, two);
    assert.isNull(strip.group(three, trip));
    strip.move(three, 0, trip);
    assert.deepStrictEqual(grouped(strip, other), ["three"]);
    strip.moveTo(two, other, 0);
    assert.deepStrictEqual(grouped(strip, other), ["two", "three"]);
    assert.deepStrictEqual(grouped(strip, id), ["one:trip"]);
    assert.deepStrictEqual(strip.tabsOf(trip), [one]);
  });

  it("moves a group whole along its strip, after the pinned tabs and never into another group", () => {
    const five = ref("five");
    const { strip, id } = withTabs("one", "two", "three", "four", "five");
    strip.pin(one, true);
    const trip = groupOf(strip, "trip", four, five);
    groupOf(strip, "work", two, three);
    strip.moveGroup(trip, id, 0);
    assert.deepStrictEqual(grouped(strip, id), [
      "one",
      "four:trip",
      "five:trip",
      "two:work",
      "three:work",
    ]);
    // Let go between two and three, it goes after their group.
    strip.moveGroup(trip, id, 2);
    assert.deepStrictEqual(grouped(strip, id), [
      "one",
      "two:work",
      "three:work",
      "four:trip",
      "five:trip",
    ]);
  });

  it("moves a group to a new window, on its tab in front, and the window it left shows its neighbour", () => {
    const { strip, id } = withTabs("one", "two", "three", "four");
    const trip = groupOf(strip, "trip", two, three);
    strip.put(three);
    const shown = strip.moveGroup(trip, null, null);
    assert.strictEqual(shown, three);
    const away = strip.windowOf(three);
    assert.isDefined(away);
    if (away === undefined) return;
    assert.notStrictEqual(away, id);
    assert.deepStrictEqual(grouped(strip, away), ["two:trip", "three:trip"]);
    assert.strictEqual(strip.front(away), three);
    assert.deepStrictEqual(grouped(strip, id), ["one", "four"]);
    assert.strictEqual(strip.front(id), four);
    // Its last group moved on, the window is gone.
    strip.moveGroup(trip, id, null);
    assert.deepStrictEqual(grouped(strip, id), ["one", "four", "two:trip", "three:trip"]);
    assert.notInclude(strip.windows(), away);
  });

  it("keeps a group out of a window of the other kind", () => {
    const { strip, id } = withTabs("one", "two");
    const trip = groupOf(strip, "trip", one, two);
    const hidden = strip.newWindow("private");
    strip.openedByPerson(three, "private", null, hidden);
    assert.isNull(strip.moveGroup(trip, hidden, null));
    assert.deepStrictEqual(grouped(strip, id), ["one:trip", "two:trip"]);
    assert.deepStrictEqual(names(strip.order(hidden)), ["three"]);
  });
});

describe("saved groups", () => {
  it("has a saved group open once: the group that was it, or that comes back as it, is no longer", () => {
    const { strip } = withTabs("one", "two", "three");
    const saved = SavedTabGroupId.make("saved-trip");
    const trip = groupOf(strip, "trip", one);
    const work = groupOf(strip, "work", two);
    strip.linkGroup(trip, saved);
    strip.linkGroup(work, saved);
    assert.isNull(strip.groupAt(trip)?.saved);
    assert.strictEqual(strip.groupAt(work)?.saved, saved);
    // A closed group opened again, as it was, while that saved group is open.
    strip.join(three, {
      id: "closed-trip",
      title: "trip",
      color: "teal",
      collapsed: false,
      saved,
    });
    assert.isNull(strip.groupAt("closed-trip")?.saved);
  });
});

describe("what was closed", () => {
  const pages = (path: string) => ({
    pages: [
      { url: "about:blank", title: "" },
      { url: `https://example.com/${path}`, title: path },
    ],
    index: 1,
  });
  /** The window of `names`, each on a page of its own name. */
  const onPages = (...tabs: ReadonlyArray<string>) => {
    const made = withTabs(...tabs);
    for (const name of tabs) made.strip.navigated(ref(name), `https://example.com/${name}`);
    return made;
  };

  it("keeps a closed tab with its pages, where it was and in its group, and opens the last closed first", () => {
    const { strip, id } = onPages("one", "two", "three");
    const trip = groupOf(strip, "trip", two);
    const color = strip.groupAt(trip)?.color;
    assert.isDefined(color);
    strip.closed(two, pages("two"));
    strip.closed(one, null);
    const [last, before] = strip.recentlyClosed("shared");
    assert.deepInclude(last, {
      kind: "tab",
      window: id,
      index: 0,
      group: null,
      tab: { url: "https://example.com/one", internal: null, pinned: false, history: null },
    });
    assert.deepInclude(before, {
      kind: "tab",
      window: id,
      index: 1,
      group: { id: trip, title: "trip", color, collapsed: false, saved: null },
      tab: { url: "https://example.com/two", internal: null, pinned: false, history: pages("two") },
    });
    assert.strictEqual(strip.reopen("shared", null)?.id, last?.id);
    assert.strictEqual(strip.reopen("shared", before?.id ?? null)?.id, before?.id);
    assert.isUndefined(strip.reopen("shared", null));
  });

  it("keeps a private tab for the private windows alone, and nothing of a new tab that never went anywhere", () => {
    const { strip } = withTabs("one", "two");
    const away = strip.newWindow("private");
    strip.openedByPerson(ref("private"), "private", null, away);
    strip.openedByPerson(ref("kept"), "private", null, away);
    strip.navigated(ref("private"), "https://example.com/private");
    strip.closed(ref("private"), null);
    strip.closed(one, null);
    assert.deepStrictEqual(strip.recentlyClosed("shared"), []);
    assert.deepInclude(strip.recentlyClosed("private")[0], {
      kind: "tab",
      window: away,
      tab: { url: "https://example.com/private", internal: null, pinned: false, history: null },
    });
  });

  it("keeps the 25 closed last", () => {
    const strip = empty();
    const id = strip.newWindow("shared");
    for (let at = 0; at < 30; at++) {
      const each = ref(String(at));
      strip.openedByPerson(each, "shared", null, id);
      strip.navigated(each, `https://example.com/${at}`);
      strip.closed(each, null);
    }
    const kept = strip.recentlyClosed("shared");
    assert.lengthOf(kept, 25);
    assert.deepInclude(kept[0], {
      tab: { url: "https://example.com/29", internal: null, pinned: false, history: null },
    });
  });

  it("keeps a group closing whole as one, with its tabs' pages, and none of them on its own", () => {
    const { strip, id } = onPages("one", "two", "three");
    const trip = groupOf(strip, "trip", two, three);
    strip.closingGroup(trip, (each) => (each === two ? pages("two") : null));
    strip.closed(two, pages("two"));
    strip.closed(three, null);
    const kept = strip.recentlyClosed("shared");
    assert.lengthOf(kept, 1);
    assert.deepInclude(kept[0], {
      kind: "group",
      window: id,
      index: 1,
      tabs: [
        { url: "https://example.com/two", internal: null, pinned: false, history: pages("two") },
        { url: "https://example.com/three", internal: null, pinned: false, history: null },
      ],
    });
  });

  it("keeps a window put away until it opens again, or its last tab goes", () => {
    const strip = empty();
    const first = windowWith(strip, "one");
    const second = windowWith(strip, "two");
    strip.windowAway(first);
    strip.windowAway(second);
    assert.deepStrictEqual(
      strip.recentlyClosed("shared").map((each) => (each.kind === "window" ? each.window : null)),
      [second, first],
    );
    strip.windowBack(second);
    strip.closed(one, null);
    assert.deepStrictEqual(strip.recentlyClosed("shared"), []);
  });

  it("keeps what an earlier launch could open again, in no window of this one", () => {
    const strip = empty();
    const tab = { url: "https://example.com/one", internal: null, pinned: true, history: null };
    strip.keepClosed([
      { kind: "tab", index: 0, group: null, tab },
      { kind: "tab", index: 3, group: null, tab },
    ]);
    assert.deepStrictEqual(
      strip
        .recentlyClosed("shared")
        .map((each) => (each.kind === "tab" ? [each.index, each.window] : null)),
      [
        [0, null],
        [3, null],
      ],
    );
  });
});

describe("an installed app's window", () => {
  const APP = BrowserAppId.make("0123456789abcdef0123456789abcdef");

  /** A browser's window with `one`, then an app's with `two`, used last. */
  const withApp = () => {
    const strip = empty();
    const browser = windowWith(strip, "one");
    const app = strip.newAppWindow(APP);
    strip.openedByPerson(two, "shared", null, app);
    strip.used(app);
    return { strip, browser, app };
  };

  it("holds the tab it was made for, and is not where a tab from nowhere in particular goes", () => {
    const { strip, browser, app } = withApp();
    assert.deepStrictEqual(names(strip.order(app)), ["two"]);
    assert.strictEqual(strip.appOf(app), APP);
    assert.strictEqual(strip.lastUsed("shared"), browser);
    strip.opened(three, "shared", null);
    assert.deepStrictEqual(names(strip.order(browser)), ["one", "three"]);
  });

  it("sends a page its tab opens, and a tab asked for in it, to the browser's window", () => {
    const { strip, browser, app } = withApp();
    strip.opened(three, "shared", two);
    strip.openedByPerson(four, "shared", two, app);
    assert.deepStrictEqual(names(strip.order(app)), ["two"]);
    assert.deepStrictEqual(names(strip.order(browser)), ["one", "three", "four"]);
  });

  it("takes no tab moved to it, and its own goes back to the browser's", () => {
    const { strip, browser, app } = withApp();
    strip.moveTo(one, app, null);
    assert.deepStrictEqual(names(strip.order(browser)), ["one"]);
    strip.moveTo(two, strip.lastUsed("shared"), null);
    assert.deepStrictEqual(names(strip.order(browser)), ["one", "two"]);
    assert.isFalse(strip.windows().includes(app));
  });
});

describe("a pop-up's window", () => {
  it("holds its tab alone, of either kind, and what it opens goes to a window of the browser", () => {
    for (const kind of ["shared", "private"] as const) {
      const strip = empty();
      const browser = strip.newWindow(kind);
      strip.openedByPerson(one, kind, null, browser);
      const popup = strip.openedAsPopup(two, kind);
      strip.used(popup);
      assert.strictEqual(strip.front(popup), two);
      assert.strictEqual(strip.lastUsed(kind), browser);
      strip.opened(three, kind, two);
      assert.deepStrictEqual(names(strip.order(browser)), ["one", "three"]);
      assert.deepStrictEqual(names(strip.order(popup)), ["two"]);
      strip.closed(two, null);
      assert.notInclude(strip.windows(), popup);
    }
  });
});
