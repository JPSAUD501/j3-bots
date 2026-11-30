// SPDX-License-Identifier: AGPL-3.0-or-later
import { TelegramUsername, type TelegramSummary } from "@j3-bots/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";
import { historyActions, stoppedBy } from "./history.ts";

const username = Schema.decodeSync(TelegramUsername)("lia_j3_bot");

const summary = (extra: Partial<TelegramSummary> = {}): TelegramSummary => ({
  username,
  state: "active",
  blocked: false,
  unread: false,
  waiting: false,
  live: false,
  undelivered: [],
  lastEntry: null,
  lastActivityAt: null,
  ...extra,
});

describe("a Telegram message's menu", () => {
  it("offers Reply in app, Copy and Open in Telegram, in that order, and never React", () => {
    expect(historyActions({ text: "See you at ten" }, username)).toEqual([
      "reply-in-app",
      "copy",
      "open-in-telegram",
    ]);
  });

  it("copies only a message with words", () => {
    expect(historyActions({ text: "  \n" }, username)).toEqual([
      "reply-in-app",
      "open-in-telegram",
    ]);
  });

  it("opens nothing in Telegram once the bot is off it", () => {
    expect(historyActions({ text: "Hi" }, null)).toEqual(["reply-in-app", "copy"]);
  });
});

describe("why a Telegram conversation stopped", () => {
  it("says nothing while the bot works there, or once it is off Telegram", () => {
    expect(stoppedBy(summary())).toBeNull();
    expect(stoppedBy(null)).toBeNull();
  });

  it("says the person blocked it before how its token fares", () => {
    expect(stoppedBy(summary({ blocked: true, state: "token-revoked" }))).toBe("blocked");
    expect(stoppedBy(summary({ state: "token-revoked" }))).toBe("token-revoked");
    expect(stoppedBy(summary({ state: "conflict" }))).toBe("conflict");
  });
});
