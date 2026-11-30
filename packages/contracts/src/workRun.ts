// SPDX-License-Identifier: AGPL-3.0-or-later
import type { WorkStep } from "./entry.ts";
import type { WorkRun } from "./work.ts";

/** What of a step says which run it joins. */
export type RunStep = Pick<WorkStep, "kind" | "tool" | "label" | "skill" | "fill" | "browser">;

/**
 * What a step joins a run of others by: steps in a row with the same key
 * fold into one line of the turn's work. A tool step's key is its tool, a
 * connector's tool by its label, which names the connector and the tool, a
 * connector's skill by the skill; a tool J3 Bots cannot name by its readable
 * name; any other step by its kind. A login's fill joins nothing: it says
 * what was filled and where, so it always has a line of its own; nor does a
 * browser batch, which opens to its own steps. Null for a step that joins
 * nothing.
 */
export function stepRunKey(step: RunStep): string | null {
  if (step.fill !== undefined || step.tool === "login") return null;
  if (step.browser?.action === "batch") return null;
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
 * The run a turn's work is on once `step`, a step new to it, is written:
 * `run`, the one it was on, a step longer, when `step` joins `previous`,
 * the latest of its steps that is not quiet, and the bot said nothing since
 * `previous` started; a run of `step` alone when it can start one; else
 * none. A quiet step leaves the run as it was. A run is extended one step
 * at a time, as each is written, never worked out again from all of them.
 */
export function nextRun(
  run: WorkRun | null,
  previous: RunStep | null,
  step: RunStep,
  saidSincePrevious: boolean,
): WorkRun | null {
  if (isQuietStep(step)) return run;
  const key = stepRunKey(step);
  if (key === null) return null;
  const joins =
    run !== null && previous !== null && !saidSincePrevious && stepRunKey(previous) === key;
  return { kind: step.kind, tool: step.tool, count: joins ? run.count + 1 : 1 };
}
