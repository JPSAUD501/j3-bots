// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ArrangedRoster, BotItem } from "@j3-bots/client-runtime/presentation";
import {
  BotId,
  EntryId,
  ModelId,
  pairBotIds,
  PairSeq,
  ProviderId,
  RoomId,
  type RosterItem,
  SectionId,
  type TeammatePair,
} from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";
import {
  foundEntries,
  pinColumns,
  pinnedHeight,
  rosterEntries,
  rosterSizes,
} from "./rosterEntries.ts";

// The touch scale's lines, `text-base`, `text-sm` and `text-xs`, at the default font size.
const sizes = rosterSizes({ base: 22, sm: 22, xs: 16 });

// Every title takes one line, as a short one does.
const oneLine = () => 1;

const bot = (name: string): BotItem => ({
  _tag: "bot",
  bot: {
    id: BotId.make(name),
    profile: { name, title: "", avatar: { shape: "dome", color: "cobalt" }, job: "" },
    model: { providerId: ProviderId.make("claude"), modelId: ModelId.make("opus") },
    effort: null,
    fast: false,
    permissionMode: "auto",
    primary: false,
    pinned: false,
    hidden: false,
    sectionId: null,
    state: { _tag: "idle" },
    settingsHeld: false,
    forceStop: false,
    stopping: false,
    opening: false,
    openingStarted: false,
    browser: false,
    onScreen: false,
    suggestedReply: null,
    temperament: null,
    moment: null,
    createdAt: DateTime.makeUnsafe(0),
  },
  lastEntry: null,
  lastActivityAt: null,
  unread: false,
});

const room = (name: string): RosterItem => ({
  _tag: "room",
  room: {
    id: RoomId.make(name),
    name,
    status: "active",
    members: [BotId.make("Ada"), BotId.make("Bo")],
    pinned: false,
    hidden: true,
    createdAt: DateTime.makeUnsafe(0),
    work: "none",
    forceStop: false,
    answering: [],
    memberWork: [],
  },
  lastEntry: null,
  lastActivityAt: null,
  unread: true,
});

const pair = (from: string, to: string): TeammatePair => ({
  botIds: pairBotIds(BotId.make(from), BotId.make(to)),
  lastMessage: {
    seq: PairSeq.make(1),
    from: BotId.make(from),
    to: BotId.make(to),
    sentEntryId: EntryId.make(`sent-${from}`),
    receivedEntryId: EntryId.make(`received-${to}`),
    urgent: false,
    state: "sent",
    createdAt: DateTime.makeUnsafe(0),
    text: "On it.",
  },
  count: 1,
});

const arranged = (parts: Partial<ArrangedRoster>): ArrangedRoster => ({
  pinned: [],
  main: [],
  sections: [],
  hidden: [],
  ...parts,
});

describe("the pinned band", () => {
  it("fits as many bots on a line as the width gives each room for a name", () => {
    expect(pinColumns(412)).toBe(4);
    expect(pinColumns(280)).toBe(3);
  });

  it("grows by a line for each line of bots, and takes no room with none", () => {
    const band = (count: number) => pinnedHeight(count, 4, sizes.pinCell);
    expect(band(0)).toBe(0);
    expect(band(1)).toBe(band(4));
    expect(band(5)).toBe(band(8));
    expect(band(5)).toBeGreaterThan(band(4));
  });
});

describe("rosterSizes", () => {
  it("keeps the design's heights at the default font size", () => {
    expect(sizes).toEqual({
      row: 68,
      titleLine: 16,
      section: 48,
      empty: 40,
      backstage: 56,
      pinCell: 94,
    });
  });

  it("grows each entry with its text at a larger font size, never below the design", () => {
    const large = rosterSizes({ base: 40, sm: 38, xs: 30 });
    expect(large.row).toBe(40 + 2 + 38 + 18);
    expect(large.section).toBe(38 + 26);
    expect(large.pinCell).toBe(64 + 8 + 38);
    expect(rosterSizes({ base: 18, sm: 17, xs: 14 })).toMatchObject({
      row: 68,
      section: 48,
      backstage: 56,
    });
  });
});

describe("rosterEntries", () => {
  it("lists the band first, even empty, then the rows, then the way behind the scenes", () => {
    const entries = rosterEntries(
      arranged({
        pinned: [{ _tag: "bot", item: bot("Ada") }],
        main: [bot("Bo"), bot("Cy")],
        hidden: [bot("Di")],
      }),
      [],
      412,
      new Set(),
      sizes,
      oneLine,
    );
    expect(entries.map((entry) => entry.key)).toEqual(["pinned", "bot:Bo", "bot:Cy", "backstage"]);
    const inList = rosterEntries(
      arranged({ main: [bot("Bo")] }),
      [],
      412,
      new Set(),
      sizes,
      oneLine,
    );
    expect(inList.map((entry) => entry.key)).toEqual(["pinned", "bot:Bo"]);
  });

  it("lists the way behind the scenes for a room there alone, with the room in it", () => {
    const entries = rosterEntries(
      arranged({ hidden: [room("Launch")] }),
      [],
      412,
      new Set(),
      sizes,
      oneLine,
    );
    expect(entries.at(-1)).toMatchObject({ kind: "backstage", items: [room("Launch")] });
  });

  it("lists each section after the main rows: its bots, the empty line, or only its header when folded, which still says something is unread", () => {
    const work = { id: SectionId.make("work"), name: "Work" };
    const home = { id: SectionId.make("home"), name: "Home" };
    const trips = { id: SectionId.make("trips"), name: "Trips" };
    const entries = rosterEntries(
      arranged({
        main: [bot("Bo")],
        sections: [
          { section: work, items: [bot("Cy"), bot("Di")] },
          { section: home, items: [] },
          { section: trips, items: [{ ...bot("Ed"), unread: true }] },
        ],
      }),
      [],
      412,
      new Set([trips.id]),
      sizes,
      oneLine,
    );
    expect(entries.map((entry) => entry.key)).toEqual([
      "pinned",
      "bot:Bo",
      "section:work",
      "bot:Cy",
      "bot:Di",
      "section:home",
      "empty:home",
      "section:trips",
    ]);
    expect(entries.at(-1)).toMatchObject({ kind: "section", count: 1, folded: true, unread: true });
  });

  it("counts the pairs of bots behind the scenes, on the way there after every section", () => {
    const work = { id: SectionId.make("work"), name: "Work" };
    const entries = rosterEntries(
      arranged({
        main: [bot("Bo")],
        sections: [{ section: work, items: [bot("Cy")] }],
        hidden: [bot("Di")],
      }),
      [pair("Bo", "Cy"), pair("Ada", "Bo")],
      412,
      new Set(),
      sizes,
      oneLine,
    );
    expect(entries.map((entry) => entry.kind)).toEqual([
      "pinned",
      "row",
      "section",
      "row",
      "backstage",
    ]);
    expect(entries.at(-1)).toMatchObject({ kind: "backstage", pairs: 2 });
    const onlyPairs = rosterEntries(
      arranged({ main: [bot("Bo")] }),
      [pair("Bo", "Cy")],
      412,
      new Set(),
      sizes,
      oneLine,
    );
    expect(onlyPairs.at(-1)).toMatchObject({ kind: "backstage", items: [], pairs: 1 });
  });
});

describe("a row's height", () => {
  it("grows by each line a bot's title takes, between its name and its status line", () => {
    const titled = (title: string): BotItem => {
      const item = bot(title);
      return { ...item, bot: { ...item.bot, profile: { ...item.bot.profile, title } } };
    };
    const lines = (title: string) => (title.length > 10 ? 2 : 1);
    const heights = rosterEntries(
      arranged({ main: [bot("Bo"), titled("Research"), titled("Instagram posts")] }),
      [],
      412,
      new Set(),
      sizes,
      lines,
    ).flatMap((entry) => (entry.kind === "row" ? [entry.height] : []));
    expect(heights).toEqual([sizes.row, sizes.row + 2 + 16, sizes.row + 2 + 2 * 16]);
  });
});

describe("foundEntries", () => {
  it("lists the pairs a search found under their header, after the rows, and no header without one", () => {
    const found = foundEntries([bot("Bo")], [pair("Bo", "Cy")], sizes, oneLine);
    expect(found.map((entry) => entry.kind)).toEqual(["row", "between", "pair"]);
    expect(foundEntries([bot("Bo")], [], sizes, oneLine).map((entry) => entry.kind)).toEqual([
      "row",
    ]);
  });
});
