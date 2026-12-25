// SPDX-License-Identifier: AGPL-3.0-or-later
import { BotId, EntryId, EntryOrder, type WorkFoldEntry } from "@j3-bots/contracts";
import { describe, expect, it } from "vite-plus/test";
import { at, handoff, message, screenRun } from "../../test/fixtures.ts";
import { sameRow } from "./sameRow.ts";
import { buildTimeline, type TimelineItem } from "./timeline.ts";
import { type LiveTurn, withLiveTurn } from "./turn.ts";

interface Row {
  readonly item: TimelineItem;
  readonly saidAt?: ReadonlyArray<number>;
  readonly arriving: boolean;
}

const same = sameRow<Row>()(["item", "saidAt", "arriving"]);

/** The keys of `after`'s rows that draw again, or are new, coming from `before`. */
const drawnAgain = (before: ReadonlyArray<TimelineItem>, after: ReadonlyArray<TimelineItem>) =>
  after.flatMap((item) => {
    const was = before.find((row) => row.key === item.key);
    return was !== undefined && same({ item: was, arriving: false }, { item, arriving: false })
      ? []
      : [item.key];
  });

const scout = { _tag: "bot", botId: BotId.make("scout") } as const;
const started = at("2026-11-20T10:04:00Z");
const fold: WorkFoldEntry = {
  _tag: "work-fold",
  id: EntryId.make("fold"),
  order: EntryOrder.make(500),
  author: scout,
  createdAt: at("2026-11-20T10:04:05Z"),
  turnStartedAt: started,
  stepCount: 1,
  apps: [],
  work: null,
  status: { _tag: "running" },
};

describe("sameRow", () => {
  const asked = message("2026-11-20T10:00:00Z");
  const answer = message("2026-11-20T10:01:00Z", scout);
  const more = message("2026-11-20T10:01:30Z", scout);
  const sent = handoff("2026-11-20T10:02:00Z", "scout", "wren", "sent");
  const run = screenRun("2026-11-20T10:03:00Z", null);
  const entries = [asked, answer, more, sent, run, fold];

  it("keeps every row made afresh from the same entries", () => {
    expect(drawnAgain(buildTimeline(entries), buildTimeline(entries))).toEqual([]);
  });

  it("draws again only the message whose place in its group changed", () => {
    expect(
      drawnAgain(buildTimeline([asked, answer]), buildTimeline([asked, answer, more])),
    ).toEqual([answer.id, more.id]);
  });

  it("draws again an entry the server changed", () => {
    const edited = { ...answer, text: "Hello again" };
    expect(drawnAgain(buildTimeline([asked, answer]), buildTimeline([asked, edited]))).toEqual([
      answer.id,
    ]);
  });

  it("draws again a line that tells one more entry under the same key", () => {
    const back = handoff("2026-11-20T10:02:30Z", "scout", "wren", "received");
    expect(drawnAgain(buildTimeline([asked, sent]), buildTimeline([asked, sent, back]))).toEqual([
      sent.id,
    ]);
    const next = screenRun("2026-11-20T10:03:30Z", null);
    const [line] = buildTimeline([run]).slice(-1);
    expect(drawnAgain(buildTimeline([run]), buildTimeline([run, next]))).toEqual([line?.key]);
  });

  it("draws a turn's row again as the turn ends, though its fold stays the same", () => {
    const turn: LiveTurn = { botId: scout.botId, startedAt: started };
    const running = withLiveTurn(buildTimeline(entries), turn);
    const ended = buildTimeline(entries);
    expect(drawnAgain(running, ended)).toEqual([ended.at(-1)?.key]);
  });

  it("reads into when the bot spoke, and goes by identity for the rest", () => {
    const [item] = buildTimeline([asked]);
    if (item === undefined) throw new Error("No row.");
    const row: Row = { item, saidAt: [1, 2], arriving: false };
    expect(same(row, { ...row, saidAt: [1, 2] })).toBe(true);
    expect(same(row, { ...row, saidAt: [1, 2, 3] })).toBe(false);
    expect(same(row, { ...row, arriving: true })).toBe(false);
  });
});
