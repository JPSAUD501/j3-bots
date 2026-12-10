// SPDX-License-Identifier: AGPL-3.0-or-later
import { BotId, type Routine, RoutineId } from "@j3-bots/contracts";
import { describe, expect, it } from "vite-plus/test";
import { at, bot, botApp } from "../../test/fixtures.ts";
import { appsInDetails, noticeSettingsBot, routinesInDetails, shortlist } from "./details.ts";

const routine = (name: string, enabled: boolean, nextRunAt: string | null): Routine => ({
  id: RoutineId.make(name),
  botId: bot("Lia").id,
  name,
  instruction: "Check the prices.",
  trigger: { _tag: "schedule", cron: "0 18 * * *", timeZone: "America/Sao_Paulo" },
  enabled,
  webhookUrl: null,
  nextRunAt: nextRunAt === null ? null : at(nextRunAt),
  lastRun: null,
  runCount: 0,
});

describe("shortlist", () => {
  it("shows the first three rows and counts the whole list only when some are left out", () => {
    expect(shortlist([1, 2, 3])).toEqual({ rows: [1, 2, 3], all: null });
    expect(shortlist([1, 2, 3, 4, 5])).toEqual({ rows: [1, 2, 3], all: 5 });
  });
});

describe("routinesInDetails", () => {
  it("puts what runs on its own first, soonest first, and paused ones last as they came", () => {
    const names = routinesInDetails([
      routine("paused-a", false, "2026-11-20T08:00:00Z"),
      routine("no-next-run", true, null),
      routine("tomorrow", true, "2026-11-21T08:00:00Z"),
      routine("paused-b", false, null),
      routine("today", true, "2026-11-20T18:00:00Z"),
    ]).map((r) => r.name);
    expect(names).toEqual(["today", "tomorrow", "no-next-run", "paused-a", "paused-b"]);
  });
});

describe("appsInDetails", () => {
  it("keeps the library's order and puts the archived apps after the rest", () => {
    const maker = bot("Lia").id;
    const names = appsInDetails([
      botApp("Old list", maker, { archived: true }),
      botApp("Groceries", maker),
      botApp("Budget", maker),
    ]).map((app) => app.name);
    expect(names).toEqual(["Groceries", "Budget", "Old list"]);
  });
});

describe("noticeSettingsBot", () => {
  const lia = bot("Lia").id;
  const juniper = BotId.make("juniper");

  it("leads a notice that names a setting to the bot it is about", () => {
    expect(noticeSettingsBot({ _tag: "session-not-ready" }, lia)).toBe(lia);
    expect(
      noticeSettingsBot(
        { _tag: "permission-mode-refused", permissionMode: "full-access", allowed: "auto" },
        lia,
      ),
    ).toBe(lia);
    expect(noticeSettingsBot({ _tag: "asks-before-acting", permissionMode: "auto" }, lia)).toBe(
      lia,
    );
    // In a room, a member's refused mode names the member.
    expect(noticeSettingsBot({ _tag: "member-mode-refused", botId: juniper }, null)).toBe(juniper);
  });

  it("leads nowhere from a notice no setting of the bot changes", () => {
    expect(
      noticeSettingsBot({ _tag: "asks-before-acting", permissionMode: "full-access" }, lia),
    ).toBeNull();
    expect(noticeSettingsBot({ _tag: "session-lost" }, lia)).toBeNull();
    expect(noticeSettingsBot({ _tag: "session-not-ready" }, null)).toBeNull();
  });
});
