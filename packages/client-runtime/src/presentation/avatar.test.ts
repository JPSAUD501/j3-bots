// SPDX-License-Identifier: AGPL-3.0-or-later
import { BotId, EntryId, type BotState, type NotificationKind } from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";
import { at, preview } from "../../test/fixtures.ts";
import { avatarLook, notificationState, speakingUntil } from "./avatar.ts";

const since = at("2026-11-20T10:00:00Z");
const working: BotState = {
  _tag: "working",
  since,
  stalled: false,
  typing: false,
  retrying: false,
  activity: null,
  activityKind: null,
  tool: null,
  littleOnes: 0,
};
const quiet = { unread: false, speaking: false, offline: false };

describe("avatarLook", () => {
  it("shows a turn under way as thinking or working, and an idle bot as idle", () => {
    expect(avatarLook({ _tag: "idle" }, quiet)).toEqual({ state: "idle", stalled: false });
    expect(
      avatarLook(
        {
          _tag: "thinking",
          since,
          stalled: false,
          typing: false,
          retrying: false,
        },
        quiet,
      ).state,
    ).toBe("thinking");
    expect(avatarLook(working, quiet).state).toBe("working");
  });

  it("shows an idle bot with something unread as unread, and a busy one as busy", () => {
    expect(avatarLook({ _tag: "idle" }, { ...quiet, unread: true }).state).toBe("unread");
    expect(avatarLook(working, { ...quiet, unread: true }).state).toBe("working");
  });

  it("lets a bot speak over its turn, but never over what waits on the operator", () => {
    const speaking = { ...quiet, speaking: true };
    expect(avatarLook(working, speaking).state).toBe("speaking");
    expect(avatarLook({ _tag: "idle" }, { ...speaking, unread: true }).state).toBe("speaking");
    expect(
      avatarLook({ _tag: "waiting", entryId: EntryId.make("q"), since: null }, speaking).state,
    ).toBe("waiting");
    expect(
      avatarLook({ _tag: "blocked", failure: "usage-limit", retryAt: null }, speaking).state,
    ).toBe("blocked");
  });

  it("shows every bot asleep while the client cannot see the server", () => {
    expect(
      avatarLook(
        { _tag: "waiting", entryId: EntryId.make("q"), since: null },
        { ...quiet, offline: true },
      ),
    ).toEqual({ state: "offline", stalled: false });
  });

  it("holds a stalled turn still, thinking or working alike", () => {
    expect(avatarLook({ ...working, stalled: true }, quiet)).toEqual({
      state: "working",
      stalled: true,
    });
    expect(
      avatarLook(
        {
          _tag: "thinking",
          since,
          stalled: true,
          typing: false,
          retrying: false,
        },
        quiet,
      ).stalled,
    ).toBe(true);
  });
});

describe("notificationState", () => {
  it.each(["question", "approval", "secret-request"] as const)(
    "shows a %s as waiting on the operator, though the roster still has the bot working",
    (kind: NotificationKind) => {
      expect(notificationState({ kind }, working)).toBe("waiting");
    },
  );

  it("shows a message as unread, even while the turn goes on", () => {
    expect(notificationState({ kind: "message" }, working)).toBe("unread");
    expect(notificationState({ kind: "message" }, { _tag: "idle" })).toBe("unread");
  });

  it("shows a blocked bot as blocked, and one waiting on another card as waiting", () => {
    const blocked: BotState = { _tag: "blocked", failure: "usage-limit", retryAt: null };
    expect(notificationState({ kind: "message" }, blocked)).toBe("blocked");
    expect(
      notificationState(
        { kind: "message" },
        { _tag: "waiting", entryId: EntryId.make("q"), since: null },
      ),
    ).toBe("waiting");
  });
});

describe("speakingUntil", () => {
  const id = BotId.make("ada");
  it("lets a bot speak for a while after its own message arrives, longer for a longer one", () => {
    const short = preview("2026-11-20T10:00:00Z", "message", "Hi", { _tag: "bot", botId: id });
    const long = preview("2026-11-20T10:00:00Z", "message", "x".repeat(90), {
      _tag: "bot",
      botId: id,
    });
    const sent = DateTime.toEpochMillis(at("2026-11-20T10:00:00Z"));
    const until = speakingUntil(short, id);
    expect(until).toBeGreaterThan(sent);
    expect(speakingUntil(long, id)).toBeGreaterThan(until ?? Infinity);
  });

  it("does not for the operator's message, another bot's, or a card", () => {
    expect(speakingUntil(preview("2026-11-20T10:00:00Z"), id)).toBeNull();
    expect(
      speakingUntil(
        preview("2026-11-20T10:00:00Z", "message", "Hi", {
          _tag: "bot",
          botId: BotId.make("bea"),
        }),
        id,
      ),
    ).toBeNull();
    expect(
      speakingUntil(
        preview("2026-11-20T10:00:00Z", "question", "Which?", { _tag: "bot", botId: id }),
        id,
      ),
    ).toBeNull();
  });
});
