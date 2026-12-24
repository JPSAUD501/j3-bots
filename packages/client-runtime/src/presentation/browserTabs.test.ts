// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  BotId,
  BROWSER_PERSON_HOLD_MS,
  BrowserTabRef,
  DeviceId,
  type SharedBrowserTab,
} from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";
import {
  botsTab,
  botViewerTab,
  followedBot,
  frozenOf,
  holdEnd,
  listedTabs,
  neighborTab,
  nextLineChange,
  NO_PAGE_USE,
  NO_PAGE_USE_STATE,
  type PageUseEvent,
  pageUseStep,
  sharedViewerTab,
  tabGridOf,
  shownTab,
  tabAfterClose,
  groupFaces,
  tabFaces,
  tabLine,
  type ViewerTab,
} from "./browserTabs.ts";

const ana = BotId.make("bot_ana");
const lia = BotId.make("bot_lia");
const here = DeviceId.make("dev_phone");
const laptop = DeviceId.make("dev_laptop");
const now = 1_800_000_000_000;

const shared = (changes: Partial<SharedBrowserTab> = {}): SharedBrowserTab => ({
  ref: BrowserTabRef.make("tab_a"),
  url: "https://bakery.example/orders",
  title: "Orders",
  loading: false,
  where: { kind: "desktop", device: laptop },
  openedBy: { kind: "bot", botId: ana },
  onIt: [ana, lia],
  acting: null,
  heldBy: null,
  dialog: null,
  private: false,
  ...changes,
});

const viewerTab = (changes: Partial<SharedBrowserTab> = {}) =>
  sharedViewerTab(shared(changes), here);
const inputAt = (at: number) => ({ ...NO_PAGE_USE, lastInputAt: at });

describe("the tab's line", () => {
  it("names the bots on the tab while nothing holds it, one acting or not", () => {
    expect(tabLine(viewerTab({ acting: lia }), NO_PAGE_USE, now)).toEqual({
      _tag: "on-it",
      bots: [ana, lia],
    });
    expect(tabLine(viewerTab({ onIt: [] }), NO_PAGE_USE, now)).toEqual({ _tag: "empty" });
  });

  it("says the bots wait from the moment this device touches the page, before the server says so", () => {
    expect(tabLine(viewerTab({ acting: ana }), inputAt(now), now)._tag).toBe("waits-for-you");
  });

  it("counts the last three seconds of the hold down, then gives the line back", () => {
    const use = inputAt(now);
    const end = now + BROWSER_PERSON_HOLD_MS;
    expect(tabLine(viewerTab(), use, end - 3_000)).toEqual({
      _tag: "back-in",
      bots: [ana, lia],
      seconds: 3,
    });
    expect(tabLine(viewerTab(), use, end - 2_500)).toMatchObject({ seconds: 3 });
    expect(tabLine(viewerTab(), use, end - 1)).toMatchObject({ seconds: 1 });
    expect(tabLine(viewerTab(), use, end)._tag).toBe("on-it");
  });

  it("follows the server's end of the hold when it is later than this device's own", () => {
    const until = DateTime.makeUnsafe(now + 20_000);
    const tab = viewerTab({ heldBy: { kind: "person", device: here, until } });
    expect(tabLine(tab, inputAt(now), now + 15_000)._tag).toBe("waits-for-you");
    expect(tabLine(tab, NO_PAGE_USE, now + 18_000)).toMatchObject({ seconds: 2 });
  });

  it("holds with no countdown while the keyboard is up, and waits for Continue after Wait for me", () => {
    const tab = viewerTab();
    expect(tabLine(tab, { ...inputAt(now), keyboard: true }, now + 60_000)._tag).toBe(
      "waits-for-you",
    );
    expect(tabLine(tab, { ...NO_PAGE_USE, waiting: true }, now)._tag).toBe("waits-until-continue");
    const held = viewerTab({ heldBy: { kind: "person", device: here, until: null } });
    expect(tabLine(held, NO_PAGE_USE, now)._tag).toBe("waits-until-continue");
  });

  it("says the page is in use elsewhere while another device holds it, whatever this one did", () => {
    const tab = viewerTab({
      heldBy: { kind: "person", device: laptop, until: DateTime.makeUnsafe(now + 5_000) },
    });
    expect(tabLine(tab, inputAt(now), now)._tag).toBe("elsewhere");
  });

  it("offers Continue for a Wait for me asked on another device, once no bot is on the tab too", () => {
    const heldBy = { kind: "person", device: laptop, until: null } as const;
    const open = { ...heldBy, anywhere: true } as const;
    expect(tabLine(viewerTab({ heldBy: open }), NO_PAGE_USE, now)._tag).toBe(
      "waits-until-continue",
    );
    expect(tabLine(viewerTab({ heldBy: open, onIt: [] }), NO_PAGE_USE, now)._tag).toBe(
      "waits-until-continue",
    );
    // On the device that asked too, but not for a keyboard up on a page no bot is on.
    const mine = viewerTab({ heldBy: { ...open, device: here }, onIt: [] });
    expect(tabLine(mine, NO_PAGE_USE, now)._tag).toBe("waits-until-continue");
    expect(tabLine(mine, { ...NO_PAGE_USE, keyboard: true }, now)._tag).toBe("empty");
    // An older server lets only the device that asked end it.
    expect(tabLine(viewerTab({ heldBy }), NO_PAGE_USE, now)._tag).toBe("elsewhere");
  });

  it("changes by itself only at the countdown's start and each of its seconds", () => {
    const use = inputAt(now);
    const end = now + BROWSER_PERSON_HOLD_MS;
    expect(nextLineChange(viewerTab(), use, now)).toBe(end - 3_000);
    expect(nextLineChange(viewerTab(), use, end - 3_000)).toBe(end - 2_000);
    expect(nextLineChange(viewerTab(), use, end - 2_400)).toBe(end - 2_000);
    expect(nextLineChange(viewerTab(), NO_PAGE_USE, now)).toBeNull();
    expect(nextLineChange(viewerTab(), { ...use, keyboard: true }, now)).toBeNull();
  });
});

describe("a tab of one bot's list", () => {
  it("reads as the shared list does: a bot that holds it between actions is on it, not acting", () => {
    const tab = {
      ref: BrowserTabRef.make("tab_lease"),
      botId: ana,
      url: "",
      title: "",
      loading: false,
      controller: "bot",
      front: true,
      onIt: [ana, lia],
      acting: null,
      heldBy: { kind: "bot", botId: ana, until: DateTime.makeUnsafe(now + 5_000) },
    } as const;
    expect(tabLine(botViewerTab(tab, here), NO_PAGE_USE, now)).toEqual({
      _tag: "on-it",
      bots: [ana, lia],
    });
  });
});

describe("a tab from a server before shared tabs", () => {
  it("has its one bot on it, acting while it controls the tab, held here while this device has it", () => {
    const tab = {
      ref: BrowserTabRef.make("tab_old"),
      botId: ana,
      url: "",
      title: "",
      loading: false,
      controller: "bot",
      front: true,
    } as const;
    expect(botViewerTab(tab, here)).toMatchObject({ onIt: [ana], acting: ana, where: null });
    expect(botViewerTab({ ...tab, controller: "you" }, here).holder).toEqual({ _tag: "taken" });
  });

  it("ends the hold of a tab taken there 10 s after this device's last input, as on any server", () => {
    const taken = botViewerTab(
      {
        ref: BrowserTabRef.make("tab_old"),
        botId: ana,
        url: "",
        title: "",
        loading: false,
        controller: "you",
        front: true,
      },
      here,
    );
    const end = now + BROWSER_PERSON_HOLD_MS;
    expect(holdEnd(taken, inputAt(now), now)).toBe(end);
    expect(tabLine(taken, inputAt(now), end - 1_000)).toEqual({
      _tag: "back-in",
      bots: [ana],
      seconds: 1,
    });
    expect(holdEnd(taken, inputAt(now), end)).toBe("none");
    // Taken with nothing done here since, as before the app restarted: nothing holds it here.
    expect(holdEnd(taken, NO_PAGE_USE, now)).toBe("none");
  });
});

describe("faces and following", () => {
  it("lights the acting bot, and the one that waits for the person in amber", () => {
    expect(tabFaces(viewerTab({ acting: ana }), new Set([lia]))).toEqual([
      { botId: ana, light: "acting" },
      { botId: lia, light: "waiting" },
    ]);
  });

  it("puts on a group's chip each bot on its tabs once, the one waiting for the person first", () => {
    const moss = BotId.make("bot-moss");
    expect(
      groupFaces([
        [{ botId: ana, light: "still" }],
        [
          { botId: moss, light: "acting" },
          { botId: lia, light: "still" },
        ],
        [{ botId: ana, light: "waiting" }],
      ]),
    ).toEqual([
      { botId: ana, light: "waiting" },
      { botId: moss, light: "acting" },
    ]);
    expect(groupFaces([[], []])).toEqual([]);
  });

  it("never shows a face on a private tab", () => {
    expect(viewerTab({ private: true, acting: ana }).onIt).toEqual([]);
  });

  it("follows the acting bot, else the one that worked on the tab last", () => {
    expect(followedBot(viewerTab({ acting: lia }))).toBe(lia);
    expect(followedBot(viewerTab({ onIt: [lia, ana] }))).toBe(lia);
    expect(followedBot(viewerTab({ onIt: [] }))).toBeNull();
  });
});

describe("the tabs", () => {
  const tab = (name: string, changes: Partial<SharedBrowserTab> = {}): ViewerTab =>
    viewerTab({ ref: BrowserTabRef.make(name), ...changes });
  const [a, b, c] = [tab("a", { onIt: [lia] }), tab("b", { onIt: [ana, lia] }), tab("c")];

  it("finds the tab a bot's card shows: where it acts, else where it was last", () => {
    expect(botsTab([a, b], lia)?.ref).toBe(a.ref);
    expect(botsTab([a, tab("b", { acting: lia })], lia)?.ref).toBe("b");
    expect(botsTab([a], ana)).toBeNull();
  });

  it("swipes to the neighbor, and stops at the ends", () => {
    expect(neighborTab([a, b, c], b.ref, 1)?.ref).toBe(c.ref);
    expect(neighborTab([a, b, c], a.ref, -1)).toBeNull();
  });

  it("puts a group's tabs in one card where its first tab was, and every other tab in its own", () => {
    const trip = { id: "g_trip", title: "Trip", color: "teal" } as const;
    const inTrip = (name: string) => tab(name, { group: trip });
    const cards = tabGridOf([a, inTrip("t1"), b, inTrip("t2"), c]);
    expect(
      cards.map((card) =>
        card.kind === "tab"
          ? card.tab.ref
          : `${card.group.title}:${card.tabs.map((each) => each.ref).join()}`,
      ),
    ).toEqual([a.ref, "Trip:t1,t2", b.ref, c.ref]);
  });

  it("lists neither private tabs nor those closing for Undo", () => {
    const hidden = tab("p", { private: true });
    expect(listedTabs([a, hidden, b], new Set([a.ref])).map((each) => each.ref)).toEqual([b.ref]);
  });

  it("shows the tab that took the closed one's place, else the one before it", () => {
    expect(tabAfterClose([a, b, c], [a, c], b.ref)?.ref).toBe(c.ref);
    expect(tabAfterClose([a, b, c], [a, b], c.ref)?.ref).toBe(b.ref);
    expect(tabAfterClose([a], [], a.ref)).toBeNull();
  });
});

describe("a frozen picture", () => {
  it("says this device is offline first, then that the computer went away", () => {
    const parked = { kind: "parked" } as const;
    const onServer = { kind: "server" } as const;
    expect(frozenOf({ where: parked, online: false, status: "live" })._tag).toBe("you-offline");
    expect(frozenOf({ where: parked, online: true, status: "live" })._tag).toBe("parked");
    expect(frozenOf({ where: onServer, online: true, status: "reconnecting" })._tag).toBe(
      "reconnecting",
    );
    expect(frozenOf({ where: onServer, online: true, status: "live" })._tag).toBe("live");
  });

  it("says the tab's computer disconnected while it may still come back", () => {
    const device = DeviceId.make("laptop");
    const away = { kind: "desktop", device, away: true } as const;
    expect(frozenOf({ where: away, online: true, status: "live" })._tag).toBe("away");
    expect(frozenOf({ where: away, online: true, status: "reconnecting" })._tag).toBe("away");
    expect(frozenOf({ where: away, online: false, status: "live" })._tag).toBe("you-offline");
    const back = { kind: "desktop", device } as const;
    expect(frozenOf({ where: back, online: true, status: "live" })._tag).toBe("live");
  });

  it("is on its way, not paused, while a browser opens it or is about to for this view", () => {
    const at = (opens: "now" | "opening" | "asked") =>
      frozenOf({ where: { kind: "parked", opens }, online: true, status: "live" });
    expect(at("now")._tag).toBe("opening");
    expect(at("opening")._tag).toBe("opening");
    expect(at("asked")).toEqual({ _tag: "parked", asks: true, problem: null, device: null });
    // A view that ended, as one another device replaced, could not open it: a press would do nothing.
    expect(
      frozenOf({ where: { kind: "parked", opens: "asked" }, online: true, status: "ended" })._tag,
    ).toBe("live");
  });
});

describe("what the person's use of a page sends", () => {
  const click = {
    type: "pointer",
    action: "down",
    x: 10,
    y: 10,
    button: "left",
    buttons: 1,
    clickCount: 1,
    modifiers: 0,
  } as const;
  const hover = { ...click, action: "move", button: "none", buttons: 0 } as const;
  const run = (shared: boolean, events: ReadonlyArray<PageUseEvent>) =>
    events.reduce(
      (done, event, index) => {
        const next = pageUseStep(done.state, event, shared, now + index);
        return { state: next.state, sent: [...done.sent, ...next.send.map((frame) => frame.type)] };
      },
      { state: NO_PAGE_USE_STATE, sent: [] as ReadonlyArray<string> },
    );

  it("sends input alone to a server that shares its tabs: touching is taking", () => {
    expect(run(true, [{ _tag: "input", input: click }]).sent).toEqual(["pointer"]);
  });

  it("takes the tab first from a server before, once, and gives it back when the hold ends", () => {
    const touched = run(false, [
      { _tag: "input", input: click },
      { _tag: "input", input: click },
      { _tag: "hold-ended" },
    ]);
    expect(touched.sent).toEqual(["take", "pointer", "pointer", "release"]);
  });

  it("drops Wait for me once another device is seen holding the tab", () => {
    const refused = run(true, [{ _tag: "wait-for-me" }, { _tag: "hold-lost" }]);
    expect(refused.sent).toEqual(["take"]);
    expect(refused.state).toEqual(NO_PAGE_USE_STATE);
  });

  it("scrolls without taking the tab, but from a server before, which drops it otherwise", () => {
    const wheel = { type: "wheel", x: 10, y: 10, deltaX: 0, deltaY: 90, modifiers: 0 } as const;
    const shared = run(true, [{ _tag: "input", input: wheel }]);
    expect(shared.sent).toEqual(["wheel"]);
    expect(shared.state.use.lastInputAt).toBeNull();
    expect(run(false, [{ _tag: "input", input: wheel }]).sent).toEqual(["take", "wheel"]);
  });

  it("never holds the tab for a pointer that only moves", () => {
    const moved = run(false, [{ _tag: "input", input: hover }]);
    expect(moved.sent).toEqual(["pointer"]);
    expect(moved.state.use.lastInputAt).toBeNull();
  });

  it("holds while the keyboard is up, and keeps the usual hold from when it goes down", () => {
    const typed = run(true, [
      { _tag: "keyboard", up: true },
      { _tag: "keyboard", up: false },
    ]);
    expect(typed.sent).toEqual(["take", "release"]);
    expect(typed.state.use).toEqual({ lastInputAt: now + 1, waiting: false, keyboard: false });
    expect(pageUseStep(typed.state, { _tag: "keyboard", up: false }, true, now).send).toEqual([]);
    expect(
      pageUseStep(
        { ...NO_PAGE_USE_STATE, use: { ...NO_PAGE_USE, keyboard: true }, keyboardUp: true },
        { _tag: "keyboard", up: false },
        true,
        now,
      ).send,
    ).toEqual([{ type: "release", idle: true, typing: true }]);
  });

  it("holds the tab again as they type on, once another device ended the hold their keyboard had", () => {
    const over = run(true, [{ _tag: "keyboard", up: true }, { _tag: "hold-lost" }]);
    expect(over.state).toEqual({ ...NO_PAGE_USE_STATE, keyboardUp: true });
    const typed = pageUseStep(
      over.state,
      { _tag: "input", input: { type: "text", text: "a" } },
      true,
      now,
    );
    expect(typed.send).toEqual([
      { type: "take", typing: true },
      { type: "text", text: "a" },
    ]);
    expect(pageUseStep(over.state, { _tag: "keyboard", up: false }, true, now).send).toEqual([]);
  });

  it("keeps Wait for me through the keyboard, until Continue", () => {
    const waited = run(true, [
      { _tag: "wait-for-me" },
      { _tag: "keyboard", up: true },
      { _tag: "keyboard", up: false },
    ]);
    expect(waited.sent).toEqual(["take"]);
    expect(tabLine(viewerTab(), waited.state.use, now + 60_000)._tag).toBe("waits-until-continue");
    expect(run(true, [{ _tag: "wait-for-me" }, { _tag: "give-back" }]).sent).toEqual([
      "take",
      "release",
    ]);
  });

  it("gives the tab back on leaving only when this view held it", () => {
    expect(run(true, [{ _tag: "leave" }]).sent).toEqual([]);
    expect(run(true, [{ _tag: "input", input: click }, { _tag: "leave" }]).sent).toEqual([
      "pointer",
      "release",
    ]);
  });
});

describe("the tab a live view shows", () => {
  const tab = (ref: string, onIt: ReadonlyArray<BotId> = []) =>
    viewerTab({ ref: BrowserTabRef.make(ref), onIt });
  const [a, b, c] = [tab("tab_a"), tab("tab_b", [lia]), tab("tab_c")];

  it("opens on the tab of the bot the person came from, else the first", () => {
    const opening = { shown: { ref: null, fresh: false }, before: null, after: [a, b, c] };
    expect(shownTab({ ...opening, from: lia }).ref).toBe(b.ref);
    expect(shownTab({ ...opening, from: ana }).ref).toBe(a.ref);
  });

  it("keeps its tab through changes, and moves to the one in its place once it closes", () => {
    const shown = { ref: b.ref, fresh: false };
    expect(shownTab({ shown, before: [a, b, c], after: [c, b], from: null }).ref).toBe(b.ref);
    expect(shownTab({ shown, before: [a, b, c], after: [a, c], from: null }).ref).toBe(c.ref);
  });

  it("waits for a tab the person just opened, until the list holds it", () => {
    const fresh = { ref: BrowserTabRef.make("tab_new"), fresh: true };
    expect(shownTab({ shown: fresh, before: [a], after: [a], from: null })).toEqual(fresh);
    const arrived = shownTab({ shown: fresh, before: [a], after: [a, tab("tab_new")], from: null });
    expect(arrived).toEqual({ ref: fresh.ref, fresh: false });
  });

  it("opens on the first tab when the one it was opened on is not listed", () => {
    const missing = { ref: BrowserTabRef.make("tab_gone"), fresh: false };
    expect(shownTab({ shown: missing, before: null, after: [a, b], from: null }).ref).toBe(a.ref);
  });
});
