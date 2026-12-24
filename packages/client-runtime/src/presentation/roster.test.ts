// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type CommandError,
  Conflict,
  EntryId,
  NotFound,
  RoomId,
  SectionId,
  type Bot,
  type EntryPreview,
  type Room,
  type RosterItem,
} from "@j3-bots/contracts";
import { describe, expect, it } from "vite-plus/test";
import { at, bot, botApp, preview, teammateMessage, teammatePair } from "../../test/fixtures.ts";
import type { IntentResult } from "../intents/Actions.ts";
import {
  arrangedOrder,
  arrangeRoster,
  betweenBots,
  filterPairs,
  filterRoster,
  memberStack,
  movePin,
  orderRoster,
  pinKeyOf,
  type PinnedTile,
} from "./roster.ts";
import { botStop, roomStop, roomStopFailed } from "./stopping.ts";

const row = (b: Bot, lastEntry: EntryPreview | null = null, unread = false): RosterItem => ({
  _tag: "bot",
  bot: b,
  lastEntry,
  lastActivityAt: lastEntry?.createdAt ?? null,
  unread,
});

const room = (
  lastEntry: EntryPreview | null,
  options: { readonly name?: string; readonly pinned?: boolean; readonly hidden?: boolean } = {},
): RosterItem => ({
  _tag: "room",
  room: {
    id: RoomId.make((options.name ?? "Launch").toLowerCase()),
    name: options.name ?? "Launch",
    status: "active",
    members: [bot("Scout").id, bot("Wren").id],
    pinned: options.pinned ?? false,
    hidden: options.hidden ?? false,
    createdAt: at("2026-11-01T00:00:00Z"),
    work: "none",
    forceStop: false,
    answering: [],
    memberWork: [],
  },
  lastEntry,
  lastActivityAt: lastEntry?.createdAt ?? null,
  unread: false,
});

const names = (items: ReadonlyArray<RosterItem>) =>
  items.map((i) => (i._tag === "bot" ? i.bot.profile.name : i.room.name));

const tileNames = (tiles: ReadonlyArray<PinnedTile>) =>
  tiles.map((tile) => (tile._tag === "app" ? tile.app.name : names([tile.item])[0]));

describe("orderRoster", () => {
  it("puts pinned rows first, then by the last message, whoever needs the operator, then the longest there", () => {
    const items = [
      row(bot("Quiet")),
      row(bot("Recent"), preview("2026-11-20T14:00:00Z")),
      row(
        bot("Newcomer", { _tag: "idle" }, { createdAt: at("2026-03-01T00:00:00Z") }),
        preview("2026-11-20T09:00:00Z"),
      ),
      row(bot("Older"), preview("2026-11-20T09:00:00Z")),
      row(bot("Unread"), preview("2026-11-19T09:00:00Z"), true),
      row(
        bot("Asking", { _tag: "waiting", entryId: EntryId.make("ask"), since: null }),
        preview("2026-11-20T09:30:00Z"),
        true,
      ),
      row(bot("New", { _tag: "idle" }, { createdAt: at("2026-11-20T12:00:00Z") })),
      row(bot("Away", { _tag: "idle" }, { hidden: true }), preview("2026-11-20T10:00:00Z")),
      row(bot("Pinned", { _tag: "idle" }, { pinned: true })),
    ];
    expect(names(orderRoster(items))).toEqual([
      "Pinned",
      "Recent",
      "New",
      "Away",
      "Asking",
      "Older",
      "Newcomer",
      "Unread",
      "Quiet",
    ]);
  });
});

describe("arrangeRoster", () => {
  const work = { id: SectionId.make("work"), name: "Work" };
  const home = { id: SectionId.make("home"), name: "Home" };
  const gone = SectionId.make("gone");

  it("draws pinned bots apart, sections in their order, and hidden bots and rooms only as hidden", () => {
    const arranged = arrangeRoster(
      [
        row(bot("Pinned", { _tag: "idle" }, { pinned: true, sectionId: work.id })),
        row(bot("Ana", { _tag: "idle" }, { sectionId: work.id })),
        room(null),
        row(bot("Loose")),
        row(bot("Orphan", { _tag: "idle" }, { sectionId: gone })),
        row(bot("Away", { _tag: "idle" }, { hidden: true, pinned: true, sectionId: work.id })),
        room(null, { name: "Crew", hidden: true, pinned: true }),
        row(bot("Bia", { _tag: "idle" }, { sectionId: work.id })),
      ],
      [home, work],
      null,
    );

    expect(tileNames(arranged.pinned)).toEqual(["Pinned"]);
    expect(names(arranged.main)).toEqual(["Launch", "Loose", "Orphan"]);
    expect(arranged.sections.map(({ section, items }) => [section.name, names(items)])).toEqual([
      ["Home", []],
      ["Work", ["Ana", "Bia"]],
    ]);
    expect(names(arranged.hidden)).toEqual(["Away", "Crew"]);
    expect(names(arrangedOrder(arranged, () => false))).toEqual([
      "Pinned",
      "Launch",
      "Loose",
      "Orphan",
      "Ana",
      "Bia",
    ]);
    expect(names(arrangedOrder(arranged, (id) => id === work.id))).toEqual([
      "Pinned",
      "Launch",
      "Loose",
      "Orphan",
    ]);
  });

  describe("with the server's Pinned strip", () => {
    const scoutBot = bot("Scout", { _tag: "idle" }, { pinned: true });
    const wrenId = bot("Wren").id;
    const awayId = bot("Away").id;
    const launchId = RoomId.make("launch");
    const scout = row(scoutBot);
    const wren = row(bot("Wren", { _tag: "idle" }, { sectionId: work.id }));
    const away = row(bot("Away", { _tag: "idle" }, { hidden: true }));
    const launch = room(null);
    const list = botApp("Shopping list", scoutBot.id);
    const old = botApp("Old board", scoutBot.id, { archived: true });
    const later = botApp("Pantry", scoutBot.id);
    const pins = [
      { _tag: "app", appId: list.id },
      { _tag: "bot", botId: awayId },
      { _tag: "room", roomId: launchId },
      { _tag: "bot", botId: wrenId },
      { _tag: "app", appId: old.id },
      { _tag: "app", appId: later.id },
    ] as const;

    it("draws bots, rooms and apps in its order, leaving out what is hidden, archived or not here", () => {
      const arranged = arrangeRoster([scout, wren, away, launch], [work], {
        pins,
        apps: [list, old],
      });
      expect(tileNames(arranged.pinned)).toEqual(["Shopping list", "Launch", "Wren"]);
      // Its own pin no longer counts: the strip does not name it.
      expect(names(arranged.main)).toEqual(["Scout"]);
      expect(arranged.sections.map(({ items }) => names(items))).toEqual([[]]);
      expect(names(arranged.hidden)).toEqual(["Away"]);
      expect(names(arrangedOrder(arranged, () => false))).toEqual(["Launch", "Wren", "Scout"]);
    });

    it("leaves apps out until the library loads", () => {
      const arranged = arrangeRoster([scout, wren, away, launch], [work], { pins, apps: null });
      expect(tileNames(arranged.pinned)).toEqual(["Launch", "Wren"]);
    });

    it("moves a drawn tile among those drawn, and what is not drawn keeps its place", () => {
      const arranged = arrangeRoster([scout, wren, away, launch], [work], {
        pins,
        apps: [list, old],
      });
      const shown = arranged.pinned.map(pinKeyOf);
      expect(movePin(pins, shown, { _tag: "bot", botId: wrenId }, 0)).toEqual([
        { _tag: "bot", botId: wrenId },
        { _tag: "bot", botId: awayId },
        { _tag: "app", appId: list.id },
        { _tag: "room", roomId: launchId },
        { _tag: "app", appId: old.id },
        { _tag: "app", appId: later.id },
      ]);
      expect(movePin(pins, shown, { _tag: "app", appId: list.id }, 2)).toEqual([
        { _tag: "room", roomId: launchId },
        { _tag: "bot", botId: awayId },
        { _tag: "bot", botId: wrenId },
        { _tag: "app", appId: list.id },
        { _tag: "app", appId: old.id },
        { _tag: "app", appId: later.id },
      ]);
    });

    it("moves a tile in a strip changed since it was drawn, keeping out what left it", () => {
      const arranged = arrangeRoster([scout, wren, away, launch], [work], {
        pins,
        apps: [list, old],
      });
      const shown = arranged.pinned.map(pinKeyOf);
      // Meanwhile Launch was unpinned and Scout pinned at the front.
      const now = [
        { _tag: "bot", botId: scoutBot.id },
        { _tag: "app", appId: list.id },
        { _tag: "bot", botId: wrenId },
      ] as const;
      expect(movePin(now, shown, { _tag: "bot", botId: wrenId }, 0)).toEqual([
        { _tag: "bot", botId: scoutBot.id },
        { _tag: "bot", botId: wrenId },
        { _tag: "app", appId: list.id },
      ]);
    });
  });
});

describe("filterRoster", () => {
  const items = [
    row(
      bot(
        "João",
        { _tag: "idle" },
        {
          profile: {
            name: "João",
            title: "Research",
            avatar: { shape: "dome", color: "tomato" },
            job: "",
          },
        },
      ),
    ),
    row(bot("Pip", { _tag: "idle" }, { hidden: true })),
    room(null),
    room(null, { name: "Pit crew", hidden: true }),
  ];

  it("keeps hidden bots and rooms out until searched for", () => {
    expect(names(filterRoster(items, ""))).toEqual(["João", "Launch"]);
    expect(names(filterRoster(items, "pi"))).toEqual(["Pip", "Pit crew"]);
  });

  it("matches names and titles regardless of case and accents", () => {
    expect(names(filterRoster(items, " joao "))).toEqual(["João"]);
    expect(names(filterRoster(items, "RESEARCH"))).toEqual(["João"]);
  });
});

describe("botStop", () => {
  const since = {
    since: at("2026-11-20T15:00:00Z"),
    stalled: false,
    typing: false,
    retrying: false,
  };

  it("offers Stop while a turn runs", () => {
    expect(botStop(bot("Scout", { _tag: "thinking", ...since }))).toBe("offered");
    expect(
      botStop(
        bot("Scout", {
          _tag: "working",
          ...since,
          activity: null,
          activityKind: null,
          tool: null,
          littleOnes: 0,
        }),
      ),
    ).toBe("offered");
  });

  it("says it is stopping until the work a Stop ends has ended", () => {
    const working = { _tag: "thinking", ...since } as const;
    expect(botStop(bot("Scout", working, { stopping: true }))).toBe("stopping");
    expect(botStop(bot("Scout", working, { stopping: true, forceStop: true }))).toBe("force");
    expect(botStop(bot("Scout", { _tag: "idle" }, { stopping: true }))).toBe("hidden");
  });

  it("offers Stop to a bot at a request on a person's screen", () => {
    expect(botStop(bot("Scout", { _tag: "idle" }, { onScreen: true }))).toBe("offered");
  });

  it("offers Stop to a bot at rest whose background work holds a change of its settings", () => {
    expect(botStop(bot("Scout", { _tag: "idle" }, { settingsHeld: true }))).toBe("offered");
  });

  it("offers Force stop while the bot's AI ignores a Stop, also of work it left running", () => {
    expect(
      botStop(
        bot(
          "Scout",
          {
            _tag: "working",
            ...since,
            activity: null,
            activityKind: null,
            tool: null,
            littleOnes: 0,
          },
          { forceStop: true },
        ),
      ),
    ).toBe("force");
    expect(botStop(bot("Scout", { _tag: "idle" }, { forceStop: true }))).toBe("force");
  });

  it("offers nothing to a bot at rest with nothing held", () => {
    expect(botStop(bot("Scout"))).toBe("hidden");
  });
});

describe("roomStop", () => {
  const launch: Room = {
    id: RoomId.make("launch"),
    name: "Launch",
    status: "active",
    members: [bot("Scout").id, bot("Wren").id],
    pinned: false,
    hidden: false,
    createdAt: at("2026-11-01T00:00:00Z"),
    work: "none",
    answering: [],
    memberWork: [],
    forceStop: false,
  };

  it("offers Stop while the room's work runs, and shows it stopping until the server ends it", () => {
    expect(roomStop({ ...launch, work: "running" })).toBe("offered");
    expect(roomStop({ ...launch, work: "stopping" })).toBe("stopping");
    expect(roomStop(launch)).toBe("hidden");
  });

  it("offers Force stop while a member's AI ignores the room's Stop", () => {
    expect(roomStop({ ...launch, work: "stopping", forceStop: true })).toBe("force");
  });

  it("offers nothing in an archived room, whose archiving stopped its work", () => {
    const archived: Room = {
      ...launch,
      status: "archived",
      archivedAt: at("2026-11-20T15:00:00Z"),
    };
    expect(roomStop(archived)).toBe("hidden");
  });
});

describe("roomStopFailed", () => {
  const refused = (error: CommandError): IntentResult => ({
    _tag: "failed",
    failure: { _tag: "refused", error },
  });

  it("says nothing of a Stop refused because the room was archived meanwhile", () => {
    expect(roomStopFailed(refused(new Conflict({ reason: "room-archived" })))).toBe(false);
    expect(roomStopFailed({ _tag: "done", value: undefined })).toBe(false);
  });

  it("says every other Stop that did not take effect", () => {
    expect(roomStopFailed(refused(new Conflict({ reason: "engine-unavailable" })))).toBe(true);
    expect(roomStopFailed(refused(new NotFound({ resource: "room" })))).toBe(true);
    expect(roomStopFailed({ _tag: "failed", failure: { _tag: "unexpected" } })).toBe(true);
  });
});

describe("the roster's pairs", () => {
  const scoutAndWren = teammatePair(teammateMessage(3, "2026-11-20T10:00:00Z", "wren", "scout"));
  const scoutAndPip = teammatePair(teammateMessage(2, "2026-11-20T09:00:00Z", "scout", "pip"));
  const wrenAndGone = teammatePair(teammateMessage(1, "2026-11-20T08:00:00Z", "wren", "gone"));
  const pairs = [scoutAndWren, scoutAndPip, wrenAndGone];
  const items = [row(bot("Scout")), row(bot("Wren")), row(bot("Pip", undefined, { hidden: true }))];

  it("lists the pairs whose two bots exist, behind the scenes or not, latest first", () => {
    expect(betweenBots(pairs, items)).toEqual([scoutAndWren, scoutAndPip]);
  });

  it("finds a pair by either name, a hidden bot's too, never a deleted bot's", () => {
    expect(filterPairs(pairs, items, "pip")).toEqual([scoutAndPip]);
    expect(filterPairs(pairs, items, "wre")).toEqual([scoutAndWren]);
    expect(filterPairs(pairs, items, " ")).toEqual([scoutAndWren, scoutAndPip]);
  });
});

describe("memberStack", () => {
  it("draws three members and counts the rest", () => {
    expect(memberStack(["a", "b", "c"])).toEqual({ shown: ["a", "b", "c"], more: 0 });
    expect(memberStack(["a", "b", "c", "d", "e"])).toEqual({ shown: ["a", "b", "c"], more: 2 });
  });
});
