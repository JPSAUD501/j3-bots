// SPDX-License-Identifier: AGPL-3.0-or-later
import { EntryId, EntryOrder, type WorkFoldEntry } from "@j3-bots/contracts";
import { describe, expect, it } from "vite-plus/test";
import { at, bot, message } from "../../test/fixtures.ts";
import { writingFirstMessage } from "./opening.ts";

const started = "2026-11-20T14:00:00Z";
/** A new bot at work in its first turn, before its hello. */
const scout = bot(
  "Scout",
  {
    _tag: "working",
    since: at(started),
    stalled: false,
    typing: false,
    retrying: false,
    activity: null,
    activityKind: null,
    tool: null,
    littleOnes: 0,
  },
  { opening: true },
);

const fold = (status: WorkFoldEntry["status"]): WorkFoldEntry => ({
  _tag: "work-fold",
  id: EntryId.make("fold"),
  order: EntryOrder.make(1),
  author: { _tag: "bot", botId: scout.id },
  createdAt: at("2026-11-20T14:00:20Z"),
  turnStartedAt: at(started),
  stepCount: 1,
  apps: [],
  work: null,
  status,
});

describe("writingFirstMessage", () => {
  it("goes on through the work a bot does before it says hello", () => {
    expect(writingFirstMessage(scout, [], null)).toBe(true);
    expect(writingFirstMessage(scout, [fold({ _tag: "running" })], null)).toBe(true);
  });

  it("is over once anything else is in the conversation, or that work's turn has ended", () => {
    const hello = message("2026-11-20T14:00:30Z", { _tag: "bot", botId: scout.id }, "Hi!");
    const ended = fold({
      _tag: "finished",
      finishedAt: at("2026-11-20T14:01:00Z"),
      ending: "interrupted",
    });
    expect(writingFirstMessage(scout, [fold({ _tag: "running" }), hello], null)).toBe(false);
    expect(writingFirstMessage(scout, [ended], null)).toBe(false);
  });
});
