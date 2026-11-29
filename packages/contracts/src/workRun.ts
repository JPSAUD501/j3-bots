// SPDX-License-Identifier: AGPL-3.0-or-later
import * as DateTime from "effect/DateTime";
import type { WorkStep } from "./entry.ts";
import type { WorkRun } from "./work.ts";

/** What of a step says which run it joins. */
export type RunStep = Pick<WorkStep, "kind" | "tool" | "label" | "skill" | "fill">;

/**
 * What a step joins a run of others by: steps in a row with the same key
 * fold into one line of the turn's work. A tool step's key is its tool, a
 * connector's tool by its label, which names the connector and the tool, a
 * connector's skill by the skill; a tool J3 Bots cannot name by its readable
 * name; any other step by its kind. A login's fill joins nothing: it says
 * what was filled and where, so it always has a line of its own. Null for a
 * step that joins nothing.
 */
export function stepRunKey(step: RunStep): string | null {
  if (step.fill !== undefined || step.tool === "login") return null;
  if (step.kind !== "tool") return `kind:${step.kind}`;
  switch (step.tool) {
    case "connector":
      return `connector:${step.label ?? ""}`;
    case "connector-skill":
      return step.skill === undefined
        ? "tool:connector-skill"
        : `skill:${step.skill.connector}/${step.skill.name}`;
    case null:
    case "unknown":
      return `named:${step.label ?? ""}`;
    default:
      return `tool:${step.tool}`;
  }
}

/**
 * A step that keeps out of a run's way: an update of the harness's list of
 * what is left to do, which the turn's plan card shows. Inside a run it is
 * listed in its place and neither breaks the run nor counts in it.
 */
export const isQuietStep = (step: RunStep): boolean => step.kind === "tool" && step.tool === "plan";

/**
 * The run a turn's work is on now: the last steps alike in a row, quiet ones
 * aside, that started after `saidAt`, the time the bot last said something
 * in the conversation, which ends a run. Null before a step that can join one.
 */
export function currentRun(
  steps: ReadonlyArray<RunStep & Pick<WorkStep, "startedAt">>,
  saidAt: number | null,
): WorkRun | null {
  let run: { readonly key: string; readonly step: RunStep; count: number } | null = null;
  for (let index = steps.length - 1; index >= 0; index--) {
    const step = steps[index];
    if (step === undefined) break;
    if (saidAt !== null && DateTime.toEpochMillis(step.startedAt) < saidAt) break;
    if (isQuietStep(step)) continue;
    const key = stepRunKey(step);
    if (key === null) break;
    if (run === null) run = { key, step, count: 1 };
    else if (run.key === key) run.count++;
    else break;
  }
  return run === null ? null : { kind: run.step.kind, tool: run.step.tool, count: run.count };
}
