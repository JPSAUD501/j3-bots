// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Scout's little ones in the sample team, and what each did, as the server
 * tells it: one still working, one it handed work to that ended with little
 * ones of its own, one of those whose history can't be shown, and one that
 * never opens. Development only.
 */
import type { LittleOneHistoryState } from "@j3-bots/client-runtime";
import {
  LittleOneId,
  WorkStepId,
  type LittleOne,
  type LittleOnes,
  type WorkStep,
} from "@j3-bots/contracts";
import type { Utc } from "effect/DateTime";

/** Scout's little ones as its turn under way lists them, and the history of each that opens. */
export function scoutLittleOnes(ago: (minutes: number) => Utc): {
  readonly littleOnes: LittleOnes;
  readonly histories: Readonly<Record<string, LittleOneHistoryState>>;
} {
  const one = (
    id: string,
    label: string,
    status: LittleOne["status"],
    started: number,
    opens: boolean,
  ): LittleOne => ({
    id: LittleOneId.make(id),
    label,
    status,
    startedAt: ago(started),
    finishedAt: status === "working" ? null : ago(started - 1),
    ...(opens ? { opens: true } : {}),
  });
  const step = (
    id: string,
    kind: WorkStep["kind"],
    label: string,
    started: number,
    running = false,
  ): WorkStep => ({
    id: WorkStepId.make(id),
    kind,
    tool: null,
    label,
    status: running ? "running" : "completed",
    startedAt: ago(started),
    finishedAt: running ? null : ago(started),
  });

  const stock = one("scout-little-stock", "Checking the shop’s stock", "working", 6, true);
  const prices = one("scout-little-prices", "Comparing prices", "working", 6, false);
  const branch = one("scout-little-branch", "Asking the other branch", "done", 5, true);
  const hours = one("scout-little-hours", "Checking Saturday hours", "done", 4, true);
  const call = one("scout-little-call", "Calling the branch", "failed", 4, false);

  return {
    // Nested ones are listed with the turn's own, in the order they started.
    littleOnes: { ones: [stock, prices, branch, hours, call], working: 2, total: 5 },
    histories: {
      [stock.id]: {
        phase: "live",
        stale: false,
        history: {
          one: stock,
          task: "Check which of these three e-bikes the bike shop has in stock, and in which sizes:\n\n- Riverside 500 E\n- Tern Quick Haul\n- Gazelle Arroyo C5\n\nSay for each whether a test ride on Saturday morning is possible.",
          steps: [
            step("stock-0", "web", "Read the bike shop’s stock page", 6),
            step("stock-1", "search", "Gazelle Arroyo C5 sizes", 6),
            step("stock-2", "delegation", "Ask the other branch about sizes", 5),
            step("stock-3", "web", "Read the Tern Quick Haul’s page", 4, true),
          ],
          earlier: 0,
          found: null,
          ones: [branch],
        },
      },
      [branch.id]: {
        phase: "ended",
        stale: false,
        history: {
          one: branch,
          task: "Ask the shop’s north branch which sizes it has of the Riverside 500 E, the Tern Quick Haul and the Gazelle Arroyo C5, and when it takes test rides on Saturday.",
          steps: [
            step("branch-4", "web", "Read the north branch’s page", 5),
            step("branch-5", "delegation", "Check its Saturday hours", 4),
          ],
          earlier: 4,
          found:
            "The north branch has the Riverside 500 E in M and L, and the Gazelle Arroyo C5 in M.\nThe Tern Quick Haul is out of stock until December 3.\nTest rides on Saturday run from 9:00 to 12:00.",
          ones: [hours, call],
        },
      },
      // Marked as one that opens, but its history could not be read.
      [hours.id]: { phase: "not-found", stale: false, history: null },
    },
  };
}
