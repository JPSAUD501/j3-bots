// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  BotId,
  EntryId,
  EntryOrder,
  SiteOrigin,
  type WorkFoldEntry,
  type WorkStep,
  WorkStepId,
  nextRun,
} from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";
import { at, message } from "../../test/fixtures.ts";
import type { TimelineItem } from "./timeline.ts";
import { saidDuring, workRows, type WorkRow } from "./workRuns.ts";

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

describe("saidDuring", () => {
  const ana = BotId.make("ana");
  const lia = BotId.make("lia");
  const work = (botId: BotId, createdAt: string): TimelineItem => {
    const fold: WorkFoldEntry = {
      _tag: "work-fold",
      id: EntryId.make(`fold-${botId}-${createdAt}`),
      order: EntryOrder.make(1),
      author: { _tag: "bot", botId },
      createdAt: at(createdAt),
      turnStartedAt: at(createdAt),
      stepCount: 1,
      apps: [],
      work: null,
      run: null,
      status: { _tag: "running" },
    };
    return { kind: "work", key: fold.id, fold, live: true };
  };
  const said = (botId: BotId, createdAt: string): TimelineItem => {
    const entry = message(createdAt, { _tag: "bot", botId });
    return { kind: "message", key: entry.id, message: entry, position: "single" };
  };

  it("takes the bot's messages past other bots' work in a room, up to its own next turn", () => {
    const items = [
      work(ana, "2026-11-20T14:00:00Z"),
      work(lia, "2026-11-20T14:00:05Z"),
      said(lia, "2026-11-20T14:00:08Z"),
      said(ana, "2026-11-20T14:00:10Z"),
      work(ana, "2026-11-20T14:01:00Z"),
      said(ana, "2026-11-20T14:01:10Z"),
    ];
    expect(saidDuring(items, 0)).toEqual([DateTime.toEpochMillis(at("2026-11-20T14:00:10Z"))]);
  });
});

describe("nextRun", () => {
  it("grows the run a step at a time, past an update of the plan, until the bot speaks", () => {
    const first = browse();
    const one = nextRun(null, null, first, false);
    expect(one).toEqual({ kind: "tool", tool: "browser", count: 1 });
    expect(nextRun(one, first, plan(), false)).toBe(one);
    const two = nextRun(one, first, browse(), false);
    expect(two?.count).toBe(2);
    expect(nextRun(two, first, browse(), true)?.count).toBe(1);
    expect(nextRun(two, first, command(), false)).toEqual({
      kind: "command",
      tool: null,
      count: 1,
    });
    expect(nextRun(two, first, fill(), false)).toBeNull();
  });
});
