// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type Bot,
  BotAppId,
  EntryOrder,
  type EntryPreview,
  MAX_PINS,
  type PinKey,
  pinKeyText,
  RoomId,
  type RosterItem,
  SectionId,
} from "@j3-bots/contracts";
import { describe, expect, it } from "vite-plus/test";
import { at, bot, preview } from "../../test/fixtures.ts";
import {
  addSection,
  allowBrowser,
  arrangeStrip,
  changeSection,
  pinApp,
  placeBot,
  placeRoom,
  readThrough,
  removeBot,
  removeRoom,
  removeSection,
  type RosterView,
  stopBot,
  stopRoom,
  unread,
} from "./rosterChanges.ts";
import { ready } from "./synced.ts";

const row = (of: Bot, extra: Partial<Extract<RosterItem, { _tag: "bot" }>> = {}): RosterItem => ({
  _tag: "bot",
  bot: of,
  lastEntry: null,
  lastActivityAt: null,
  unread: false,
  ...extra,
});

const work = { id: SectionId.make("work"), name: "Work" };
const home = { id: SectionId.make("home"), name: "Home" };
const fun = { id: SectionId.make("fun"), name: "Fun" };
const launch = RoomId.make("launch");
const scout: PinKey = { _tag: "bot", botId: bot("Scout").id };
const pip: PinKey = { _tag: "bot", botId: bot("Pip").id };
const said: EntryPreview = {
  ...preview("2026-12-01T10:00:00Z"),
  order: EntryOrder.make(5),
  author: scout,
};

/** Scout, primary, pinned, in Work and unread; Pip; and the room Launch, pinned. */
const roster: RosterView = {
  items: ready<ReadonlyArray<RosterItem>>([
    row(bot("Scout", undefined, { primary: true, pinned: true, sectionId: work.id }), {
      lastEntry: said,
      unread: true,
    }),
    row(bot("Pip", undefined, { onScreen: true })),
    {
      _tag: "room",
      room: {
        id: launch,
        name: "Launch",
        status: "active",
        members: [bot("Scout").id, bot("Pip").id],
        pinned: true,
        hidden: false,
        createdAt: at("2026-11-01T00:00:00Z"),
        work: "running",
        forceStop: false,
        answering: [],
        memberWork: [],
      },
      lastEntry: null,
      lastActivityAt: null,
      unread: false,
    },
  ]),
  sections: [work, home, fun],
  strip: { pins: [scout, { _tag: "room", roomId: launch }], version: 3 },
};

const items = (view: RosterView) => (view.items._tag === "loading" ? [] : view.items.value);
const botOf = (view: RosterView, key: PinKey) =>
  items(view).flatMap((item) =>
    item._tag === "bot" && key._tag === "bot" && item.bot.id === key.botId ? [item] : [],
  )[0];
const roomOf = (view: RosterView) =>
  items(view).flatMap((item) => (item._tag === "room" ? [item.room] : []))[0];
const strip = (view: RosterView) => view.strip?.pins.map(pinKeyText);

describe("changes to the roster", () => {
  it.each([
    ["pinning", placeBot(pip.botId, { pinned: true })],
    ["hiding", placeBot(scout.botId, { hidden: true })],
    ["turning the browser on", allowBrowser(pip.botId, true)],
    ["pinning an app", pinApp(BotAppId.make("bapp_0123456789abcdef"), true)],
    ["making primary", placeBot(pip.botId, { primary: true })],
    ["archiving", placeRoom(launch, { archived: true }, at("2026-12-01T12:00:00Z"))],
    [
      "arranging",
      arrangeStrip((pins) => pins.toReversed().toSorted((a) => (a._tag === "room" ? -1 : 1))),
    ],
    ["stopping a bot", stopBot(pip.botId, false)],
    ["stopping a room", stopRoom(launch, false)],
    ["reading", readThrough({ _tag: "conversation", botId: scout.botId }, EntryOrder.make(5))],
    ["deleting a bot", removeBot(scout.botId, at("2026-12-01T12:00:00Z"))],
    ["deleting a room", removeRoom(launch)],
    ["adding a section", addSection({ id: SectionId.make("new"), name: "New" }, pip.botId)],
    ["moving a section", changeSection(fun.id, { name: "Games", before: work.id })],
    ["removing a section", removeSection(work.id)],
  ])("does nothing the second time: %s", (_, change) => {
    const once = change(roster);
    expect(once).not.toBe(roster);
    expect(change(once)).toBe(once);
  });

  it("pins a bot on its row and at the end of the strip together", () => {
    const pinned = placeBot(pip.botId, { pinned: true })(roster);
    expect(botOf(pinned, pip)?.bot.pinned).toBe(true);
    expect(strip(pinned)).toEqual(["bot:scout", "room:launch", "bot:pip"]);
    const unpinned = placeBot(scout.botId, { pinned: false })(pinned);
    expect(strip(unpinned)).toEqual(["room:launch", "bot:pip"]);
  });

  it("unpins what it hides, and draws no pin a full strip will refuse", () => {
    const hidden = placeBot(scout.botId, { hidden: true })(roster);
    expect(botOf(hidden, scout)?.bot).toMatchObject({ hidden: true, pinned: false });
    expect(strip(hidden)).toEqual(["room:launch"]);

    const full: RosterView = {
      ...roster,
      strip: {
        pins: Array.from({ length: MAX_PINS }, (_, index) => ({
          _tag: "room" as const,
          roomId: RoomId.make(`room-${index}`),
        })),
        version: 4,
      },
    };
    expect(placeBot(pip.botId, { pinned: true })(full)).toBe(full);
  });

  it("keeps one primary bot", () => {
    const placed = placeBot(pip.botId, { primary: true })(roster);
    expect(botOf(placed, pip)?.bot.primary).toBe(true);
    expect(botOf(placed, scout)?.bot.primary).toBe(false);
  });

  it("archives a room at once, and waits for the server to take one out of the archive", () => {
    const now = at("2026-12-01T12:00:00Z");
    const archived = placeRoom(launch, { archived: true }, now)(roster);
    expect(roomOf(archived)).toMatchObject({ status: "archived", archivedAt: now, pinned: true });
    expect(placeRoom(launch, { archived: false }, now)(archived)).toBe(archived);
  });

  it("takes a deleted bot out of its rooms, and archives one it leaves with a single member", () => {
    const removed = removeBot(scout.botId, at("2026-12-01T12:00:00Z"))(roster);
    expect(botOf(removed, scout)).toBeUndefined();
    expect(strip(removed)).toEqual(["room:launch"]);
    expect(roomOf(removed)).toMatchObject({ status: "archived", members: [pip.botId] });
  });

  it("unpins the rows an arrangement leaves out", () => {
    const arranged = arrangeStrip(() => [pip])(roster);
    expect(botOf(arranged, pip)?.bot.pinned).toBe(true);
    expect(botOf(arranged, scout)?.bot.pinned).toBe(false);
    expect(roomOf(arranged)?.pinned).toBe(false);
  });

  it("leaves unread what was said after the entry read", () => {
    const target = { _tag: "conversation", botId: scout.botId } as const;
    expect(botOf(readThrough(target, EntryOrder.make(5))(roster), scout)?.unread).toBe(false);
    expect(botOf(readThrough(target, EntryOrder.make(4))(roster), scout)?.unread).toBe(true);
  });

  it("marks unread only where a bot had the last word", () => {
    const of = (author: EntryPreview["author"]): RosterView => ({
      ...roster,
      items: ready([row(bot("Pip"), { lastEntry: { ...said, author } })]),
    });
    const mark = unread({ _tag: "conversation", botId: pip.botId });
    expect(botOf(mark(of(pip)), pip)?.unread).toBe(true);
    expect(botOf(mark(of({ _tag: "operator" })), pip)?.unread).toBe(false);
  });

  it("moves a section before another, or after them all, and leaves its bots when it goes", () => {
    const names = (view: RosterView) => view.sections?.map(({ name }) => name);
    expect(names(changeSection(fun.id, { before: home.id })(roster))).toEqual([
      "Work",
      "Fun",
      "Home",
    ]);
    expect(names(changeSection(work.id, { before: null })(roster))).toEqual([
      "Home",
      "Fun",
      "Work",
    ]);
    const removed = removeSection(work.id)(roster);
    expect(names(removed)).toEqual(["Home", "Fun"]);
    expect(botOf(removed, scout)?.bot.sectionId).toBeNull();
  });
});
