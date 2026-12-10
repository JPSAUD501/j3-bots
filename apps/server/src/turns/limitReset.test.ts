// SPDX-License-Identifier: AGPL-3.0-or-later
import type { UsageWindow } from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";
import { limitReset } from "./limitReset.ts";

const at = (iso: string) => DateTime.makeUnsafe(iso);

// The owner's Codex on a business workspace, at 2026-12-10T12:25Z: its five
// hours free, its week spent until 12:29, and its credits spent until the
// month ends, which is the reset Codex's error carried.
const failedAt = at("2026-12-10T12:25:00Z");
const monthEnd = at("2027-01-01T00:00:00Z");
const fiveHour: UsageWindow = {
  label: "Session",
  usedPercent: 0,
  resetsAt: at("2026-12-10T17:00:00Z"),
  kind: "five-hour",
};
const weekly: UsageWindow = {
  label: "Weekly",
  usedPercent: 100,
  resetsAt: at("2026-12-10T12:29:00Z"),
  kind: "weekly",
};
const credits: UsageWindow = {
  label: "Monthly credit limit",
  usedPercent: 100,
  resetsAt: monthEnd,
  kind: "credits",
};

describe("limitReset", () => {
  it("waits for the spent window, not the credits' renewal the error carried", () => {
    expect(
      limitReset([fiveHour, weekly, credits], { retryAt: monthEnd, failedAt, remembered: null }),
    ).toStrictEqual({ resetsAt: weekly.resetsAt, limit: "weekly" });
  });

  it("waits for the latest reset when several windows are spent", () => {
    const spentFiveHour = { ...fiveHour, usedPercent: 100 };
    expect(
      limitReset([spentFiveHour, weekly], { retryAt: monthEnd, failedAt, remembered: null }),
    ).toStrictEqual({
      resetsAt: spentFiveHour.resetsAt,
      limit: "five-hour",
    });
  });

  it("keeps the error's reset when no window is spent", () => {
    expect(
      limitReset([fiveHour, { ...weekly, usedPercent: 99 }], {
        retryAt: monthEnd,
        failedAt,
        remembered: null,
      }),
    ).toStrictEqual({ resetsAt: monthEnd, limit: null });
    expect(limitReset([], { retryAt: null, failedAt, remembered: null })).toStrictEqual({
      resetsAt: null,
      limit: null,
    });
  });

  it("ignores a spent window that had reset before the turn failed", () => {
    const stale = { ...weekly, resetsAt: at("2026-12-03T12:29:00Z") };
    const retryAt = at("2026-12-10T17:00:00Z");
    expect(limitReset([stale], { retryAt, failedAt, remembered: null })).toStrictEqual({
      resetsAt: retryAt,
      limit: null,
    });
  });

  it("leaves out a window of some models only, and a spent window with no reset", () => {
    const fable = { ...weekly, label: "Weekly · Fable", scoped: true as const };
    const noReset = { ...weekly, resetsAt: null };
    expect(
      limitReset([fable, noReset], { retryAt: monthEnd, failedAt, remembered: null }),
    ).toStrictEqual({
      resetsAt: monthEnd,
      limit: null,
    });
  });

  it("keeps the reset read before once the windows no longer show it", () => {
    // After the reset, the windows say the week has room again.
    const renewed = { ...weekly, usedPercent: 0, resetsAt: at("2026-12-17T12:29:00Z") };
    const remembered = { resetsAt: at("2026-12-10T12:29:00Z"), limit: "weekly" as const };
    expect(
      limitReset([fiveHour, renewed, credits], { retryAt: monthEnd, failedAt, remembered }),
    ).toStrictEqual(remembered);
    // The windows' own reset, while they give one, is the newer word.
    const longer = { ...weekly, resetsAt: at("2026-12-10T12:40:00Z") };
    expect(limitReset([longer], { retryAt: monthEnd, failedAt, remembered })).toStrictEqual({
      resetsAt: longer.resetsAt,
      limit: "weekly",
    });
  });

  it("names no limit for a spent window of a kind it does not know", () => {
    const other: UsageWindow = {
      label: "Daily",
      usedPercent: 100,
      resetsAt: weekly.resetsAt,
    };
    expect(limitReset([other], { retryAt: monthEnd, failedAt, remembered: null })).toStrictEqual({
      resetsAt: weekly.resetsAt,
      limit: null,
    });
  });
});
