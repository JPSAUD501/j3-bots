// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BatchRan, WorkStep } from "@j3-bots/contracts";

/**
 * How one step of a browser batch stands: it ran (`completed`), it is where
 * the batch stopped short, as it `failed` or was `stopped` before it ran or
 * finished, or it came after that and did not run (`notRun`). Null while the
 * batch runs, and when the server could not tell how far it got.
 */
export type BatchStepMark = "completed" | "failed" | "stopped" | "notRun" | null;

/** One step of a browser batch, as a step of its own with its mark. */
export interface BatchPart {
  /** Its place in the batch, counted from 1, as the bot's result numbers it. */
  readonly n: number;
  /** The batch's step as this step: its action and the site it named. */
  readonly step: WorkStep;
  readonly mark: BatchStepMark;
}

/** Where a browser batch stopped short: the step, counted from 1, and why. */
export interface BatchStop {
  readonly at: number;
  readonly why: NonNullable<BatchRan["stopped"]>;
}

/** A browser batch's steps, where it stopped short, and where it went. */
export interface BatchParts {
  readonly parts: ReadonlyArray<BatchPart>;
  /** Where it stopped short: null when it did not, or no one knows. */
  readonly stop: BatchStop | null;
  /** The last site its steps went to, if any said one. */
  readonly site: string | null;
}

const markOf = (ran: BatchRan | undefined, i: number): BatchStepMark => {
  if (ran === undefined) return null;
  if (i < ran.done) return "completed";
  if (i > ran.done || ran.stopped === undefined) return "notRun";
  return ran.stopped === "failed" ? "failed" : "stopped";
};

/**
 * A step that ran a batch of browser steps, as each of them, with how far the
 * batch got: every step before where it stopped ran, that one failed or was
 * stopped, and none after it ran. Null for any other step, and for a batch
 * whose steps its call did not name.
 */
export function batchParts(step: WorkStep): BatchParts | null {
  const browser = step.browser;
  if (browser?.action !== "batch" || browser.steps === undefined) return null;
  // How far it got means something only once it ended, and only for the steps it names.
  const ran =
    step.status !== "running" &&
    browser.ran !== undefined &&
    browser.ran.done <= browser.steps.length
      ? browser.ran
      : undefined;
  return {
    parts: browser.steps.map((part, i): BatchPart => {
      const mark = markOf(ran, i);
      // Each says what it does in the words of a step that ran; its mark says whether it did.
      return {
        n: i + 1,
        step: { ...step, browser: part, status: mark === "failed" ? "failed" : "completed" },
        mark,
      };
    }),
    stop:
      ran?.stopped === undefined || ran.done >= browser.steps.length
        ? null
        : { at: ran.done + 1, why: ran.stopped },
    site: browser.steps.findLast((part) => part.site !== undefined)?.site ?? null,
  };
}
