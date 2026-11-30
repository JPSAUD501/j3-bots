// SPDX-License-Identifier: AGPL-3.0-or-later
import { type StepBrowser, type WorkStep, WorkStepId } from "@j3-bots/contracts";
import { describe, expect, it } from "vite-plus/test";
import { at } from "../../test/fixtures.ts";
import { batchParts } from "./browserBatch.ts";

const batch = (browser: StepBrowser, status: WorkStep["status"] = "completed"): WorkStep => ({
  id: WorkStepId.make("call-1"),
  kind: "tool",
  tool: "browser",
  label: "Used the browser",
  status,
  startedAt: at("2026-11-20T14:00:00Z"),
  finishedAt: status === "running" ? null : at("2026-11-20T14:00:09Z"),
  browser,
});

const steps = [
  { action: "navigate", site: "shop.example" },
  { action: "click" },
  { action: "type" },
  { action: "press" },
] as const;

const marks = (step: WorkStep) => batchParts(step)?.parts.map((part) => part.mark);

describe("batchParts", () => {
  it("makes each step of a batch a step of its own, with the site it named", () => {
    const parts = batchParts(batch({ action: "batch", steps: [...steps], ran: { done: 4 } }));
    expect(parts?.parts.map((part) => part.step.browser)).toEqual(steps);
    expect(parts?.parts.map((part) => part.mark)).toEqual([
      "completed",
      "completed",
      "completed",
      "completed",
    ]);
    expect(parts?.stop).toBeNull();
  });

  it("marks where a batch stopped short, why, and that nothing after it ran", () => {
    const failed = batch({
      action: "batch",
      steps: [...steps],
      ran: { done: 1, stopped: "failed" },
    });
    expect(marks(failed)).toEqual(["completed", "failed", "notRun", "notRun"]);
    expect(batchParts(failed)?.stop).toEqual({ at: 2, why: "failed" });
    // Its failed step reads as failed wherever a step's own status is read.
    expect(batchParts(failed)?.parts[1]?.step.status).toBe("failed");
    const person = batch({
      action: "batch",
      steps: [...steps],
      ran: { done: 3, stopped: "person" },
    });
    expect(marks(person)).toEqual(["completed", "completed", "completed", "stopped"]);
    expect(batchParts(person)?.stop).toEqual({ at: 4, why: "person" });
  });

  it("marks nothing while the batch runs, or when no one knows how far it got", () => {
    const running = batch({ action: "batch", steps: [...steps], ran: { done: 1 } }, "running");
    expect(marks(running)).toEqual([null, null, null, null]);
    expect(marks(batch({ action: "batch", steps: [...steps] }))).toEqual([null, null, null, null]);
    // How far a batch of other steps got says nothing about these.
    expect(marks(batch({ action: "batch", steps: [...steps], ran: { done: 9 } }))).toEqual([
      null,
      null,
      null,
      null,
    ]);
  });

  it("leaves a step that is no batch, or a batch whose call named no steps, as it is", () => {
    expect(batchParts(batch({ action: "click" }))).toBeNull();
    expect(batchParts(batch({ action: "batch" }))).toBeNull();
  });
});
