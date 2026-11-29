// SPDX-License-Identifier: AGPL-3.0-or-later
import { currentRun, SiteOrigin, type WorkStep, WorkStepId } from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";
import { at } from "../../test/fixtures.ts";
import { workRows, type WorkRow } from "./workRuns.ts";

let made = 0;
/** A finished step starting a second after the one made before it. */
const step = (fields: Partial<WorkStep> = {}): WorkStep => {
  made++;
  const startedAt = at(`2026-11-20T14:00:${String(made).padStart(2, "0")}Z`);
  return {
    id: WorkStepId.make(`step-${made}`),
    kind: "tool",
    tool: "browser",
    label: "Used the browser",
    status: "completed",
    startedAt,
    finishedAt: startedAt,
    ...fields,
  };
};
const browse = (fields: Partial<WorkStep> = {}) => step(fields);
const command = () => step({ kind: "command", tool: null, label: "pnpm test" });
const plan = () => step({ tool: "plan", label: "Updated the plan" });
const fill = () =>
  step({
    tool: "login",
    label: "Filled a saved login",
    fill: {
      name: "Shop",
      secretId: null,
      field: "password",
      origin: SiteOrigin.make("https://shop.example"),
      outcome: { _tag: "filled", submitted: false },
    },
  });

/** Each row as a short word: a run by how many steps it counts, a step by its tool or kind. */
const shape = (rows: ReadonlyArray<WorkRow>) =>
  rows.map((row) =>
    row._tag === "run"
      ? `run×${row.counted.length}`
      : row._tag === "said"
        ? "said"
        : (row.step.tool ?? row.step.kind),
  );
const millis = (value: WorkStep) => DateTime.toEpochMillis(value.startedAt);

describe("workRows", () => {
  it("folds steps of one tool in a row, and leaves a step alone on its own", () => {
    const rows = workRows([browse(), browse(), browse(), command(), browse()], [], false);
    expect(shape(rows)).toEqual(["run×3", "command", "browser"]);
  });

  it("joins commands, reads and the like by their kind", () => {
    expect(shape(workRows([command(), command()], [], false))).toEqual(["run×2"]);
  });

  it("keeps a login's fill on a line of its own, and it ends the run", () => {
    const rows = workRows([browse(), browse(), fill(), browse(), browse()], [], false);
    expect(shape(rows)).toEqual(["run×2", "login", "run×2"]);
  });

  it("lists an update of the plan inside the run around it, uncounted", () => {
    const inside = plan();
    const rows = workRows([browse(), inside, browse(), plan()], [], false);
    expect(shape(rows)).toEqual(["run×2", "plan"]);
    const run = rows[0];
    expect(run?._tag === "run" && run.steps.includes(inside)).toBe(true);
  });

  it("ends a run where the bot said something, and shows where", () => {
    const first = browse();
    const second = browse();
    const before = [first, second];
    const after = [browse(), browse()];
    const said = millis(second) + 500;
    const rows = workRows([...before, ...after], [said], false);
    expect(shape(rows)).toEqual(["run×2", "said", "run×2"]);
    // What the bot said after the last step, its reply, breaks nothing.
    expect(shape(workRows(before, [millis(second) + 500], false))).toEqual(["run×2"]);
  });

  it("counts a run's failures, and shows it running only while the turn runs", () => {
    const rows = workRows(
      [browse({ status: "failed" }), browse(), browse({ status: "running", finishedAt: null })],
      [],
      true,
    );
    const run = rows[0];
    expect(run?._tag === "run" && [run.failed, run.running]).toEqual([1, true]);
    const ended = workRows([browse(), browse({ status: "running", finishedAt: null })], [], false);
    expect(ended[0]?._tag === "run" && ended[0].running).toBe(false);
  });

  it("names the last site the run's browser steps went to", () => {
    const rows = workRows(
      [
        browse({ browser: { action: "open", site: "shop.example" } }),
        browse({ browser: { action: "navigate", site: "prices.example" } }),
        browse({ browser: { action: "look" } }),
      ],
      [],
      false,
    );
    expect(rows[0]?._tag === "run" && rows[0].site).toBe("prices.example");
  });
});

describe("currentRun", () => {
  it("counts the last steps alike since the bot last spoke, past an update of the plan", () => {
    const opening = [command(), browse(), plan()];
    const fourth = browse();
    const steps = [...opening, fourth, browse()];
    expect(currentRun(steps, null)).toEqual({ kind: "tool", tool: "browser", count: 3 });
    const said = millis(fourth) - 500;
    expect(currentRun(steps, said)?.count).toBe(2);
    expect(currentRun([browse(), fill()], null)).toBeNull();
  });
});
