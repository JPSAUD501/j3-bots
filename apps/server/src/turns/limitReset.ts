// SPDX-License-Identifier: AGPL-3.0-or-later
import { UsageLimitKind, type UsageWindow } from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { Time } from "../persistence/columns.ts";

/** When a provider's usage limit lifts, and which of its limits that reset is. */
export interface LimitReset {
  /** Null when neither the windows nor the failure say. */
  readonly resetsAt: DateTime.Utc | null;
  /** The limit whose reset `resetsAt` is, when a window says it. */
  readonly limit: Exclude<UsageLimitKind, "unknown"> | null;
}

/** A reset read from a provider's spent windows (`spentReset`). */
export interface SpentReset {
  readonly resetsAt: DateTime.Utc;
  readonly limit: Exclude<UsageLimitKind, "unknown"> | null;
}

/**
 * The reset the provider's usage windows give for the usage limit a turn met
 * at `failedAt`, as the engine reports them now; null when none explains it:
 *
 * - The windows that explain the failure are those used up (`usedPercent`
 *   100) whose reset comes after the failure: a window that reset before the
 *   turn failed did not stop it, however stale its report. Usage comes back
 *   once each of them has reset, so the limit lifts at the latest of their
 *   resets, which names the limit. A reset already past means the limit has
 *   lifted.
 * - A window of credits does not count: the provider draws on credits only
 *   once the plan's allowance is spent, so spent credits never hold usage the
 *   plan still has. Nor does a window of some models only, which does not
 *   hold the others.
 */
export const spentReset = (
  windows: ReadonlyArray<UsageWindow>,
  failedAt: DateTime.Utc,
): SpentReset | null => {
  let latest: { readonly at: DateTime.Utc; readonly window: UsageWindow } | null = null;
  for (const window of windows) {
    const at = window.resetsAt;
    if (window.usedPercent < 100 || at === null) continue;
    if (window.kind === "credits" || window.scoped === true) continue;
    if (!DateTime.isGreaterThan(at, failedAt)) continue;
    if (latest === null || DateTime.isGreaterThan(at, latest.at)) latest = { at, window };
  }
  if (latest === null) return null;
  const kind = latest.window.kind;
  return {
    resetsAt: latest.at,
    limit: kind === undefined || kind === "unknown" ? null : kind,
  };
};

/**
 * When the usage limit a turn met at `failedAt` lifts: the reset its
 * provider's windows give now (`spentReset`); else the one they gave before,
 * which the server keeps on the turn (`remembered`), since the windows stop
 * showing a limit once it has reset; else the failure's own (`retryAt`),
 * which can be null.
 *
 * The failure's reset is what the provider's error carried, and it can be
 * later than usage comes back: Codex's is the latest reset of every spent
 * window, its credits' included (**Read** at T3 Code `bc0f04d`,
 * `codexUsageLimitResetAt`), so a spent weekly window and spent monthly
 * credits give the credits' renewal, weeks after Codex runs again
 * (**Verified** by the owner on 2026-12-10).
 */
export const limitReset = (
  windows: ReadonlyArray<UsageWindow>,
  failure: {
    readonly retryAt: DateTime.Utc | null;
    readonly failedAt: DateTime.Utc;
    readonly remembered: SpentReset | null;
  },
): LimitReset =>
  spentReset(windows, failure.failedAt) ??
  failure.remembered ?? { resetsAt: failure.retryAt, limit: null };

/** The reset a turn's row keeps (`limit_resets_at`, `limit_kind`), if any. */
export const RememberedReset = {
  limit_resets_at: Schema.NullOr(Time),
  limit_kind: Schema.NullOr(UsageLimitKind),
};

/** The reset a row's `RememberedReset` columns keep. */
export const rememberedOf = (row: {
  readonly limit_resets_at: DateTime.Utc | null;
  readonly limit_kind: UsageLimitKind | null;
}): SpentReset | null =>
  row.limit_resets_at === null
    ? null
    : {
        resetsAt: row.limit_resets_at,
        limit: row.limit_kind === null || row.limit_kind === "unknown" ? null : row.limit_kind,
      };

/** Whether two resets read from the windows are the same. */
export const sameReset = (a: SpentReset | null, b: SpentReset | null): boolean =>
  a === null || b === null
    ? a === b
    : DateTime.Equivalence(a.resetsAt, b.resetsAt) && a.limit === b.limit;

/**
 * The windows used up, with their kinds and resets, as one string: what
 * `limitReset` reads of a provider's windows, so a change in it is a change
 * of the reset, and a change of percent below 100 is none.
 */
export const spentWindows = (windows: ReadonlyArray<UsageWindow>): string =>
  windows
    .filter((window) => window.usedPercent >= 100)
    .map(
      (window) =>
        `${window.kind ?? ""}/${window.scoped === true}/${window.resetsAt === null ? "" : DateTime.formatIso(window.resetsAt)}`,
    )
    .join(",");
