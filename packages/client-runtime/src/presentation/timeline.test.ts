// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  BotAppId,
  BotId,
  CommandId,
  type ConnectorAppRef,
  ConnectorAppViewId,
  ConnectorId,
  EntryId,
  EntryOrder,
  type NoticeEntry,
  type RoutineChangeEntry,
  type WorkFoldEntry,
  RoutineId,
} from "@j3-bots/contracts";
import type { OutgoingMessage } from "../stores/Conversations.ts";
import { describe, expect, it } from "vite-plus/test";
import { at, handoff, message, screenRun } from "../../test/fixtures.ts";
import {
  arrivalCounts,
  arrivedRows,
  botRepliesAfter,
  buildTimeline,
  cardPlace,
  readThrough,
  rowOrder,
  type TimelineItem,
} from "./timeline.ts";

const scout = { _tag: "bot", botId: BotId.make("scout") } as const;
const wren = { _tag: "bot", botId: BotId.make("wren") } as const;
const shape = (items: ReturnType<typeof buildTimeline>) =>
  items.map((i) => (i.kind === "message" ? i.position : i.kind));

describe("readThrough", () => {
  it("reads through the highest order seen, wherever its row stands", () => {
    expect(readThrough([EntryOrder.make(3), null, EntryOrder.make(7), EntryOrder.make(5)])).toBe(7);
    expect(readThrough([null])).toBeNull();
  });
});

describe("buildTimeline", () => {
  it("groups one author's messages that follow closely", () => {
    const items = buildTimeline([
      message("2026-11-20T10:00:00Z", scout),
      message("2026-11-20T10:01:00Z", scout),
      message("2026-11-20T10:02:00Z", scout),
      message("2026-11-20T10:03:00Z", wren),
      message("2026-11-20T10:04:00Z"),
    ]);
    expect(shape(items)).toEqual(["divider", "first", "middle", "last", "single", "single"]);
  });

  it("breaks a group after a pause and puts the time between long ones", () => {
    const items = buildTimeline([
      message("2026-11-20T10:00:00Z"),
      message("2026-11-20T10:06:00Z"),
      message("2026-11-20T10:30:00Z"),
    ]);
    expect(shape(items)).toEqual(["divider", "single", "single", "divider", "single"]);
    expect(items[3]?.kind === "divider" && items[3].at).toEqual(at("2026-11-20T10:30:00Z"));
  });

  it("puts a finished turn's work under the reply it led to, and a running turn's where it is", () => {
    const fold = (status: "running" | "finished"): WorkFoldEntry => ({
      _tag: "work-fold",
      id: EntryId.make(`fold-${status}`),
      order: EntryOrder.make(2),
      author: scout,
      createdAt: at("2026-11-20T10:00:10Z"),
      turnStartedAt: null,
      stepCount: 2,
      apps: [],
      work: null,
      status:
        status === "running"
          ? { _tag: "running" }
          : {
              _tag: "finished",
              finishedAt: at("2026-11-20T10:00:50Z"),
              ending: "completed",
            },
    });
    const turn = (status: "running" | "finished") =>
      buildTimeline([
        message("2026-11-20T10:00:00Z"),
        fold(status),
        message("2026-11-20T10:00:30Z", scout),
        message("2026-11-20T10:00:40Z", scout),
        message("2026-11-20T10:00:50Z", wren),
      ]);
    expect(shape(turn("finished"))).toEqual([
      "divider",
      "single",
      "first",
      "last",
      "work",
      "single",
    ]);
    expect(shape(turn("running"))).toEqual([
      "divider",
      "single",
      "work",
      "first",
      "last",
      "single",
    ]);
  });

  it("shows a connector's app in the bot's reply where it was called, and an older fold's apps after its line", () => {
    const app = (n: number): ConnectorAppRef => ({
      viewId: ConnectorAppViewId.make(`app_${n}000000000000000`),
      connectorId: ConnectorId.make("conn_wheelhouse0000000"),
      connector: "Wheelhouse",
      glyph: null,
      tool: "Stock",
    });
    const items = buildTimeline([
      message("2026-11-20T10:00:00Z"),
      {
        _tag: "connector-app",
        id: EntryId.make("app-entry"),
        order: EntryOrder.make(2),
        author: scout,
        createdAt: at("2026-11-20T10:00:20Z"),
        app: app(1),
      },
      message("2026-11-20T10:00:30Z", scout),
      message("2026-11-20T10:00:40Z", scout),
      // A turn an older server kept its apps under.
      {
        _tag: "work-fold",
        id: EntryId.make("fold"),
        order: EntryOrder.make(5),
        author: scout,
        createdAt: at("2026-11-20T10:01:00Z"),
        turnStartedAt: null,
        stepCount: 2,
        apps: [app(2), app(3)],
        work: null,
        status: { _tag: "running" },
      },
      message("2026-11-20T10:01:10Z", scout),
    ]);
    expect(shape(items)).toEqual([
      "divider",
      "single",
      "app",
      "first",
      "last",
      "work",
      "app",
      "app",
      "single",
    ]);
    expect(items.flatMap((item) => (item.kind === "app" ? [item.app.viewId] : []))).toEqual([
      "app_1000000000000000",
      "app_2000000000000000",
      "app_3000000000000000",
    ]);
  });

  it("shows a bot's new app in its reply, a later version as a line, and its ask to delete one as a card", () => {
    const appId = BotAppId.make("bapp_shoppinglist0000");
    const published = (version: number, minute: number) =>
      ({
        _tag: "bot-app",
        id: EntryId.make(`published-${version}`),
        order: EntryOrder.make(version),
        author: scout,
        createdAt: at(`2026-11-20T10:0${minute}:00Z`),
        app: { appId, name: "Shopping list", icon: "shopping-basket", version, note: null },
      }) as const;
    const items = buildTimeline([
      message("2026-11-20T10:00:00Z"),
      published(1, 0),
      message("2026-11-20T10:01:00Z", scout),
      published(2, 2),
      {
        _tag: "bot-app-delete",
        id: EntryId.make("delete"),
        order: EntryOrder.make(5),
        author: scout,
        createdAt: at("2026-11-20T10:03:00Z"),
        app: { appId, name: "Shopping list", icon: "shopping-basket" },
        status: "pending",
      },
      {
        _tag: "notice",
        id: EntryId.make("pins"),
        order: EntryOrder.make(6),
        author: scout,
        createdAt: at("2026-11-20T10:04:00Z"),
        retryable: false,
        notice: {
          _tag: "pins-changed",
          botId: scout.botId,
          pinned: [{ _tag: "app", appId }],
          unpinned: [],
          moved: false,
        },
      },
    ]);
    expect(shape(items)).toEqual([
      "divider",
      "single",
      "bot-app",
      "single",
      "event",
      "card",
      "event",
    ]);
    expect(items.flatMap((item) => (item.kind === "event" ? [item.line._tag] : []))).toEqual([
      "app-version",
      "pins",
    ]);
    expect(items.slice(4).map(rowOrder)).toEqual([2, 5, 6]);
    expect(items[2] === undefined ? null : rowOrder(items[2])).toBe(1);
  });

  it("does not join messages across a line", () => {
    const items = buildTimeline([
      message("2026-11-20T10:00:00Z", scout),
      {
        _tag: "handoff",
        id: EntryId.make("handoff"),
        order: EntryOrder.make(1),
        author: scout,
        createdAt: at("2026-11-20T10:00:30Z"),
        recipientId: BotId.make("wren"),
        direction: "sent",
        text: "Over to you",
        urgent: false,
        state: "sent",
      },
      message("2026-11-20T10:01:00Z", scout),
    ]);
    expect(shape(items)).toEqual(["divider", "single", "event", "single"]);
  });

  it("keeps an entry, and a notice, of a kind added after this build as a line in its place", () => {
    const placed = (n: number, iso: string) => ({
      id: EntryId.make(`later-${n}`),
      order: EntryOrder.make(100 + n),
      createdAt: at(iso),
    });
    const items = buildTimeline([
      message("2026-11-20T10:00:00Z", scout),
      { _tag: "unknown", kind: "poll", ...placed(1, "2026-11-20T10:00:10Z") },
      {
        _tag: "notice",
        ...placed(2, "2026-11-20T10:00:20Z"),
        author: { _tag: "system" },
        notice: { _tag: "unknown", kind: "budget-reached" },
        retryable: true,
      },
      message("2026-11-20T10:00:30Z", scout),
    ]);
    expect(shape(items)).toEqual(["divider", "single", "unknown", "unknown", "single"]);
    expect(items.filter((item) => item.kind === "unknown")).toEqual([
      { kind: "unknown", key: "later-1", id: "later-1", order: 101 },
      { kind: "unknown", key: "later-2", id: "later-2", order: 102 },
    ]);
  });

  it("gathers a bot's times on the screen across a time, and tells the time again after them", () => {
    const items = buildTimeline([
      screenRun("2026-11-20T10:00:00Z", "2026-11-20T10:00:03Z"),
      screenRun("2026-11-20T10:30:00Z", "2026-11-20T10:30:12Z"),
      screenRun("2026-11-20T14:00:00Z", "2026-11-20T14:01:00Z"),
      message("2026-11-20T14:02:00Z"),
      screenRun("2026-11-20T14:03:00Z", "2026-11-20T14:04:00Z"),
      screenRun("2026-11-21T10:00:00Z", null),
    ]);
    expect(
      items.map((item) =>
        item.kind === "event" && item.line._tag === "screen-runs"
          ? item.line.runs.length
          : item.kind,
      ),
    ).toEqual(["divider", 3, "divider", "message", 1, "divider", 1]);
  });

  it("joins a message on its way to the operator's group, and keeps its key once it arrives", () => {
    const commandId = CommandId.make("cmd_hello");
    const outgoing: OutgoingMessage = {
      _tag: "outgoing",
      commandId,
      target: { _tag: "conversation", botId: BotId.make("scout") },
      text: "hello",
      attachments: [],
      mentions: null,
      labels: [],
      createdAt: at("2026-11-20T10:01:00Z"),
      status: { _tag: "sending" },
    };
    const sending = buildTimeline([message("2026-11-20T10:00:00Z"), outgoing]);
    expect(shape(sending)).toEqual(["divider", "first", "last"]);
    const arrived = buildTimeline([
      message("2026-11-20T10:00:00Z"),
      message("2026-11-20T10:01:00Z", { _tag: "operator" }, "hello", { commandId }),
    ]);
    expect(arrived.at(-1)?.key).toBe(sending.at(-1)?.key);
  });

  describe("routine changes", () => {
    let order = 0;
    const change = (
      iso: string,
      routine: string,
      kind: RoutineChangeEntry["change"],
      author: RoutineChangeEntry["author"] = scout,
    ): RoutineChangeEntry => {
      order += 1;
      return {
        _tag: "routine-change",
        id: EntryId.make(`change-${order}`),
        order: EntryOrder.make(order),
        author,
        createdAt: at(iso),
        routineId: RoutineId.make(routine),
        name: `${routine} ${order}`,
        change: kind,
        trigger: { _tag: "webhook" },
      };
    };
    /** Each line: its key, then each routine it tells as "routine change name". */
    const lines = (items: ReturnType<typeof buildTimeline>) =>
      items.flatMap((i) =>
        i.kind === "event" && i.line._tag === "routines"
          ? [
              `${i.key}: ${i.line.changes
                .map((c) => `${c.routineId} ${c.change} ${c.name}`)
                .join(", ")}`,
            ]
          : [],
      );

    it("folds edits that follow a routine's creation or edit into its change, with the latest", () => {
      const items = buildTimeline([
        change("2026-11-20T10:00:00Z", "digest", "created"),
        change("2026-11-20T10:00:10Z", "digest", "updated"),
        change("2026-11-20T10:00:20Z", "digest", "updated"),
        change("2026-11-20T10:00:30Z", "backup", "updated"),
        change("2026-11-20T10:00:40Z", "backup", "updated"),
      ]);
      expect(lines(items)).toEqual([
        "change-1: digest created digest 3",
        "change-4: backup updated backup 5",
      ]);
    });

    it("joins changes of the same kind to other routines into one line", () => {
      const items = buildTimeline([
        change("2026-11-20T10:10:00Z", "digest", "created"),
        change("2026-11-20T10:10:10Z", "backup", "created"),
        change("2026-11-20T10:10:20Z", "backup", "updated"),
        change("2026-11-20T10:10:30Z", "bills", "created"),
        change("2026-11-20T10:10:40Z", "digest", "created"),
      ]);
      expect(lines(items)).toEqual([
        "change-6: digest created digest 6, backup created backup 8, bills created bills 9",
        "change-10: digest created digest 10",
      ]);
    });

    it("keeps a pause, a resume and a deletion of one routine on lines of their own", () => {
      const items = buildTimeline([
        change("2026-11-20T10:30:00Z", "digest", "created"),
        change("2026-11-20T10:30:10Z", "digest", "paused"),
        change("2026-11-20T10:30:20Z", "digest", "updated"),
        change("2026-11-20T10:30:30Z", "digest", "resumed"),
        change("2026-11-20T10:30:40Z", "digest", "deleted"),
      ]);
      expect(lines(items).map((line) => line.split(" ")[2])).toEqual([
        "created",
        "paused",
        "updated",
        "resumed",
        "deleted",
      ]);
    });

    it("keeps changes apart that a message, an author, another kind or a time separates", () => {
      const items = buildTimeline([
        change("2026-11-20T11:00:00Z", "digest", "created"),
        change("2026-11-20T11:00:05Z", "backup", "paused"),
        message("2026-11-20T11:00:15Z", scout),
        change("2026-11-20T11:00:20Z", "digest", "updated"),
        change("2026-11-20T11:00:30Z", "backup", "updated", { _tag: "operator" }),
        change("2026-11-20T11:30:00Z", "bills", "updated", { _tag: "operator" }),
      ]);
      expect(lines(items).map((line) => line.split(" ").slice(1, 3).join(" "))).toEqual([
        "digest created",
        "backup paused",
        "digest updated",
        "backup updated",
        "bills updated",
      ]);
    });

    it("lets the operator read through a folded line's latest change", () => {
      const created = change("2026-11-20T12:00:10Z", "digest", "created");
      const edited = change("2026-11-20T12:00:20Z", "digest", "updated");
      const items = buildTimeline([created, edited]);
      expect(items.map(rowOrder)).toEqual([null, edited.order]);
      expect(readThrough(items.map(rowOrder))).toBe(edited.order);
    });
  });

  describe("teammate messages", () => {
    /** The runs of teammate messages among `items`, each as how many messages it tells. */
    const runs = (items: ReturnType<typeof buildTimeline>) =>
      items.map((i) =>
        i.kind === "event" && i.line._tag === "teammates"
          ? `teammates×${i.line.run.entries.length}`
          : i.kind,
      );

    it("tells consecutive messages in one line, which anything between them ends", () => {
      const items = buildTimeline([
        message("2026-11-20T10:00:00Z"),
        handoff("2026-11-20T10:01:00Z", "scout", "wren", "sent"),
        handoff("2026-11-20T10:02:00Z", "scout", "wren", "received"),
        message("2026-11-20T10:03:00Z", scout),
        handoff("2026-11-20T10:04:00Z", "scout", "wren", "sent"),
      ]);
      expect(runs(items)).toEqual(["divider", "message", "teammates×2", "message", "teammates×1"]);
    });

    it("keeps one line across a time, under the first message's key", () => {
      const first = handoff("2026-11-20T10:00:00Z", "scout", "wren", "sent");
      const items = buildTimeline([
        first,
        handoff("2026-11-20T13:00:00Z", "scout", "wren", "received"),
        message("2026-11-20T18:00:00Z"),
      ]);
      expect(runs(items)).toEqual(["divider", "teammates×2", "divider", "message"]);
      expect(items[1]?.key).toBe(first.id);
    });

    it("lists each teammate once, in the order met, with where its conversation opens", () => {
      const toWren = handoff("2026-11-20T10:00:00Z", "scout", "wren", "sent");
      const fromPip = handoff("2026-11-20T10:01:00Z", "scout", "pip", "received", "not-delivered");
      const last = handoff("2026-11-20T10:02:00Z", "scout", "wren", "received", "stopped");
      const row = buildTimeline([toWren, fromPip, last]).find((i) => i.kind === "event");
      if (row?.kind !== "event" || row.line._tag !== "teammates")
        return expect.fail("The messages were not told in one line");
      expect(row.line.run).toMatchObject({ direction: "both", undelivered: 2 });
      expect(row.line.run.pairs).toEqual([
        { peer: "wren", botIds: ["scout", "wren"], first: toWren.id, count: 2 },
        { peer: "pip", botIds: ["pip", "scout"], first: fromPip.id, count: 1 },
      ]);
      // The line is read through its newest message.
      expect(rowOrder(row)).toBe(last.order);
    });
  });

  it("tells a saved name and a routine J3 Bots paused in lines, and keeps other notices cards", () => {
    const notice = (n: number, value: NoticeEntry["notice"]): NoticeEntry => ({
      _tag: "notice",
      id: EntryId.make(`notice-${n}`),
      order: EntryOrder.make(200 + n),
      author: { _tag: "system" },
      createdAt: at(`2026-11-20T12:00:0${n}Z`),
      notice: value,
      retryable: false,
    });
    const items = buildTimeline([
      notice(1, { _tag: "operator-named", botId: scout.botId, name: "Jo" }),
      notice(2, { _tag: "routine-paused", routineId: RoutineId.make("digest"), name: "Digest" }),
      notice(3, { _tag: "session-lost" }),
    ]);
    expect(
      items.map((i) =>
        i.kind === "event" ? i.line._tag : i.kind === "card" ? i.entry._tag : i.kind,
      ),
    ).toEqual(["divider", "operator-named", "routine-paused", "notice"]);
  });
});

describe("botRepliesAfter", () => {
  const earlier = [
    message("2026-11-20T10:00:00Z", scout, "Before"),
    message("2026-11-20T10:01:00Z"),
  ];
  const since = readThrough(buildTimeline(earlier).map(rowOrder));
  const first = message("2026-11-20T10:02:00Z", scout, "First");
  const texts = (rows: ReadonlyArray<TimelineItem>) =>
    botRepliesAfter(rows, since).map((reply) => reply.text);

  it("finds what the bots said after it, and not what the operator said", () => {
    const later = [
      first,
      message("2026-11-20T10:03:00Z"),
      message("2026-11-20T10:04:00Z", wren, "Second"),
    ];
    expect(texts(buildTimeline([...earlier, ...later]))).toEqual(["First", "Second"]);
  });

  it("finds a reply wherever its row stands, above one still at work", () => {
    const rows = buildTimeline([...earlier, first]);
    const reply = rows.at(-1);
    if (reply === undefined) throw new Error("The timeline shows the reply");
    expect(texts([reply, ...rows.slice(0, -1)])).toEqual(["First"]);
  });
});

describe("arrivedRows", () => {
  it("finds nothing on a conversation's first render", () => {
    expect(arrivedRows(null, ["a", "b"])).toEqual(new Set());
  });

  it("finds the rows added after the newest one shown before", () => {
    expect(arrivedRows(["a", "b"], ["a", "b", "divider-c", "c"])).toEqual(
      new Set(["divider-c", "c"]),
    );
  });

  it("counts the first rows of an empty conversation as arrived", () => {
    expect(arrivedRows([], ["a"])).toEqual(new Set(["a"]));
  });

  it("does not count earlier rows loaded above", () => {
    expect(arrivedRows(["c", "d"], ["a", "b", "c", "d"])).toEqual(new Set());
  });

  it("does not count a row that kept its key as it changed", () => {
    expect(arrivedRows(["a", "b"], ["a", "b"])).toEqual(new Set());
  });

  it("finds rows after the newest kept row when the newest shown one went", () => {
    expect(arrivedRows(["a", "b"], ["a", "c"])).toEqual(new Set(["c"]));
  });

  it("finds what the bot says before the row of its turn under way", () => {
    expect(arrivedRows(["a", "turn"], ["a", "b", "turn"], "turn")).toEqual(new Set(["b"]));
    expect(arrivedRows(["a"], ["a", "turn"], "turn")).toEqual(new Set(["turn"]));
  });

  it("finds nothing when none of the rows shown before are left", () => {
    expect(arrivedRows(["a"], ["x", "y"])).toEqual(new Set());
  });
});

describe("arrivalCounts", () => {
  const outgoing: OutgoingMessage = {
    _tag: "outgoing",
    commandId: CommandId.make("sent-here"),
    target: { _tag: "conversation", botId: BotId.make("scout") },
    text: "On my way",
    attachments: [],
    mentions: null,
    labels: [],
    createdAt: at("2026-11-20T10:05:00Z"),
    status: { _tag: "sending" },
  };
  const rows = buildTimeline([
    message("2026-11-20T10:00:00Z", scout),
    message("2026-11-20T10:30:00Z", scout),
    message("2026-11-20T10:31:00Z", wren),
    message("2026-11-20T10:32:00Z"),
  ]);

  it("counts only what arrived, and only messages others wrote", () => {
    // Everything after the first message: a time, both bots' messages, and one the operator
    // wrote on another device.
    const [, first, ...later] = rows;
    expect(first?.kind).toBe("message");
    expect(arrivalCounts(rows, new Set(later.map((row) => row.key)))).toEqual({
      own: false,
      others: 2,
    });
  });

  it("tells a message sent from this device apart from others'", () => {
    const withOwn = buildTimeline([message("2026-11-20T10:00:00Z", scout), outgoing]);
    const own = new Set(withOwn.filter((row) => row.kind === "message").map((row) => row.key));
    expect(arrivalCounts(withOwn, own)).toEqual({ own: true, others: 1 });
  });
});

describe("cardPlace", () => {
  const card: NoticeEntry = {
    _tag: "notice",
    id: EntryId.make("card"),
    order: EntryOrder.make(2),
    author: { _tag: "system" },
    createdAt: at("2026-11-20T10:01:00Z"),
    notice: { _tag: "session-lost" },
    retryable: false,
  };
  const rows = buildTimeline([
    message("2026-11-20T10:00:00Z", scout),
    card,
    message("2026-11-20T10:02:00Z"),
    message("2026-11-20T10:03:00Z", scout),
  ]);
  const keys = rows.map((row) => row.key);
  const cardKey = rows.find((row) => row.kind === "card")?.key ?? "";
  const shown = (...which: ReadonlyArray<string | undefined>) =>
    new Set(which.filter((key) => key !== undefined));

  it("says the card shows while its row does", () => {
    expect(cardPlace(rows, shown(cardKey, keys.at(-1)), card.id)).toBe("shown");
  });

  it("points up to a card scrolled past, and down to one not reached yet", () => {
    expect(cardPlace(rows, shown(keys.at(-1)), card.id)).toBe("above");
    expect(cardPlace(rows, shown(keys[0], keys[1]), card.id)).toBe("below");
  });

  it("knows no place for a card not loaded, or before anything is known to show", () => {
    expect(cardPlace(rows, shown(keys.at(-1)), EntryId.make("older"))).toBeNull();
    expect(cardPlace(rows, shown(), card.id)).toBeNull();
  });
});
