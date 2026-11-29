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
  { opening: true, openingStarted: true },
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
  run: null,
  status,
});

describe("writingFirstMessage", () => {
  it("goes on through the work a bot does before it says hello", () => {
    expect(writingFirstMessage(scout, [])).toBe(true);
    expect(writingFirstMessage(scout, [fold({ _tag: "running" })])).toBe(true);
  });

  it("waits for the opening's turn: not while the opening waits, as for the bot that made it", () => {
    expect(writingFirstMessage({ ...scout, state: { _tag: "idle" } }, [])).toBe(false);
    // Another turn of the bot's runs while its opening still waits.
    expect(writingFirstMessage({ ...scout, openingStarted: false }, [])).toBe(false);
  });

  it("is over once anything else is in the conversation, or that work's turn has ended", () => {
    const hello = message("2026-11-20T14:00:30Z", { _tag: "bot", botId: scout.id }, "Hi!");
    const ended = fold({
      _tag: "finished",
      finishedAt: at("2026-11-20T14:01:00Z"),
      ending: "interrupted",
    });
    expect(writingFirstMessage(scout, [fold({ _tag: "running" }), hello])).toBe(false);
    expect(writingFirstMessage(scout, [ended])).toBe(false);
  });
});
