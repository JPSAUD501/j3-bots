// SPDX-License-Identifier: AGPL-3.0-or-later
import { isQuietStep, stepRunKey, type WorkStep } from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";
import type { TimelineItem } from "./timeline.ts";

/**
 * Steps of one tool or kind in a row, shown as one line of the turn's work
 * that opens to each of them: "Used the browser 10 times".
 */
export interface WorkRunRow {
  readonly _tag: "run";
  /** The first step's id: the run keeps it while it grows. */
  readonly id: WorkStep["id"];
  /** Every step of the run in order, quiet ones among them (`isQuietStep`). */
  readonly steps: ReadonlyArray<WorkStep>;
  /** The steps the run counts: all of them but the quiet ones. */
  readonly counted: ReadonlyArray<WorkStep>;
  /** How many of those failed. */
  readonly failed: number;
  /** One of its steps runs while the turn does. */
  readonly running: boolean;
  /** The last site its browser steps went to, if any said one. */
  readonly site: string | null;
}

/** Steps alike gathered so far, the first of them the one that started the run. */
interface Group {
  readonly key: string;
  readonly first: WorkStep;
  readonly steps: Array<WorkStep>;
  counted: number;
}

/** One line of a turn's work as its fold lists it. */
export type WorkRow =
  | { readonly _tag: "step"; readonly step: WorkStep }
  | WorkRunRow
  /** The bot said something between two steps, which ended the run before it. */
  | { readonly _tag: "said"; readonly key: string };

/**
 * A turn's steps as its fold lists them: steps alike in a row (`stepRunKey`),
 * two or more, fold into one run; any other step is a line of its own, a
 * login's fill always. A quiet step (`isQuietStep`) breaks no run: it is
 * listed inside the run around it, and on its own outside one. What the bot
 * said during the turn, the times in `saidAt` (epoch milliseconds), ends the
 * run before it, and shows where it was said between two steps. `turnRuns`:
 * the turn has not ended, so a step still running is shown running.
 */
export function workRows(
  steps: ReadonlyArray<WorkStep>,
  saidAt: ReadonlyArray<number>,
  turnRuns: boolean,
): ReadonlyArray<WorkRow> {
  const rows: Array<WorkRow> = [];
  // The run being gathered, in a holder the steps below and `flush` both change.
  const open: { group: Group | null } = { group: null };
  const flush = () => {
    const { group } = open;
    if (group === null) return;
    const { steps: all, first, counted } = group;
    // Quiet steps after the run's last are not part of it.
    let end = all.length;
    while (end > 0 && isQuietAt(all, end - 1)) end--;
    if (counted >= 2) rows.push(runOf(first, all.slice(0, end), turnRuns));
    else for (const step of all.slice(0, end)) rows.push({ _tag: "step", step });
    for (const step of all.slice(end)) rows.push({ _tag: "step", step });
    open.group = null;
  };
  let previous: WorkStep | null = null;
  for (const step of steps) {
    if (previous !== null && saidBetween(saidAt, previous, step)) {
      flush();
      rows.push({ _tag: "said", key: `said-${step.id}` });
    }
    previous = step;
    const { group } = open;
    if (isQuietStep(step)) {
      if (group === null) rows.push({ _tag: "step", step });
      else group.steps.push(step);
      continue;
    }
    const key = stepRunKey(step);
    if (key !== null && group?.key === key) {
      group.steps.push(step);
      group.counted++;
      continue;
    }
    flush();
    if (key === null) rows.push({ _tag: "step", step });
    else open.group = { key, first: step, steps: [step], counted: 1 };
  }
  flush();
  return rows;
}

const isQuietAt = (steps: ReadonlyArray<WorkStep>, index: number): boolean => {
  const step = steps[index];
  return step !== undefined && isQuietStep(step);
};

const millis = (step: WorkStep) => DateTime.toEpochMillis(step.startedAt);

/** Whether something was said after `before` started and before `after` did. */
const saidBetween = (saidAt: ReadonlyArray<number>, before: WorkStep, after: WorkStep) => {
  const from = millis(before);
  const to = millis(after);
  return saidAt.some((at) => at >= from && at < to);
};

function runOf(first: WorkStep, steps: ReadonlyArray<WorkStep>, turnRuns: boolean): WorkRunRow {
  const counted = steps.filter((step) => !isQuietStep(step));
  const site = steps.findLast((step) => step.browser?.site !== undefined)?.browser?.site ?? null;
  return {
    _tag: "run",
    id: first.id,
    steps,
    counted,
    failed: counted.filter((step) => step.status === "failed").length,
    running: turnRuns && steps.some((step) => step.status === "running"),
    site,
  };
}

/**
 * When the bot of the work at `index` said something during its turn, in
 * epoch milliseconds: its messages after the work's row, up to its next
 * turn's work, which `workRows` breaks runs at. In a room other bots' work
 * comes between, and is passed over.
 */
export function saidDuring(
  items: ReadonlyArray<TimelineItem>,
  index: number,
): ReadonlyArray<number> {
  const work = items[index];
  if (work?.kind !== "work" || work.fold === null) return [];
  const { author } = work.fold;
  if (author._tag !== "bot") return [];
  const said: Array<number> = [];
  for (const item of items.slice(index + 1)) {
    if (item.kind === "work") {
      const next = item.fold?.author;
      if (next === undefined || (next._tag === "bot" && next.botId === author.botId)) break;
      continue;
    }
    if (item.kind !== "message" || item.message._tag !== "message") continue;
    const by = item.message.author;
    if (by._tag === "bot" && by.botId === author.botId) {
      said.push(DateTime.toEpochMillis(item.message.createdAt));
    }
  }
  return said;
}
