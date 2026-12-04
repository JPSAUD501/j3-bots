// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { DeviceId } from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import type { UpdateRun } from "../update/run.ts";
import { endedRun, runMoved, versionChange } from "./Reports.ts";

const AT = DateTime.makeUnsafe("2026-11-20T10:00:00Z");
const after = (seconds: number) => DateTime.add(AT, { seconds });

const run = (
  outcome: UpdateRun["outcome"],
  more: Partial<Pick<UpdateRun, "by" | "reached">> = {},
): UpdateRun => ({
  schema: 1,
  id: "update_1",
  from: "0.13.0",
  to: "0.14.0",
  by: DeviceId.make("device_1"),
  stopWork: false,
  startedAt: AT,
  stage: { _tag: "restarting" },
  ...(outcome === undefined ? {} : { outcome }),
  ...more,
});

const UNTIMED = {
  downloadSeconds: null,
  verifySeconds: null,
  installSeconds: null,
  restartSeconds: null,
  durationSeconds: null,
};

describe("how an update is told", () => {
  it("tells a new release once, however it was installed", () => {
    assert.deepStrictEqual(Option.getOrNull(versionChange("0.13.0", "0.14.0"))?.properties, {
      from: "0.13.0",
      to: "0.14.0",
      outcome: "updated",
      failure: null,
      automatic: false,
      ...UNTIMED,
    });
    assert.isTrue(Option.isNone(versionChange("0.14.0", "0.14.0")));
    // The first start has nothing to compare with.
    assert.isTrue(Option.isNone(versionChange(null, "0.14.0")));
  });

  it("leaves a change of release a run made to that run's end", () => {
    const underway = run(undefined);
    assert.isTrue(runMoved(underway, "0.14.0", null));
    // Its rollback starts the release it came from again: the run tells that too.
    assert.isTrue(runMoved(underway, "0.13.0", null));
    assert.isFalse(runMoved(underway, "0.14.0", "update_1"));
    assert.isFalse(runMoved(underway, "0.15.0", null));
  });

  it("tells how each step of an update by itself took, once it ended on the new release", () => {
    const done = run(
      { _tag: "done", at: after(200) },
      {
        by: null,
        reached: { verifying: after(40), installing: after(42), restarting: after(110) },
      },
    );
    assert.deepStrictEqual(Option.getOrNull(endedRun(done, null))?.properties, {
      from: "0.13.0",
      to: "0.14.0",
      outcome: "updated",
      failure: null,
      automatic: true,
      downloadSeconds: 40,
      verifySeconds: 2,
      installSeconds: 68,
      restartSeconds: 90,
      durationSeconds: 200,
    });
  });

  it("tells an update that did not end on the new release, with why, once", () => {
    const rolledBack = run({
      _tag: "rolled-back",
      at: AT,
      reason: "health-check",
      detail: "It did not start.",
    });
    assert.deepStrictEqual(Option.getOrNull(endedRun(rolledBack, null))?.properties, {
      from: "0.13.0",
      to: "0.14.0",
      outcome: "rolled-back",
      failure: "health-check",
      automatic: false,
      ...UNTIMED,
      durationSeconds: 0,
    });
    assert.isTrue(Option.isNone(endedRun(rolledBack, "update_1")));
    // One underway is not told yet.
    assert.isTrue(Option.isNone(endedRun(run(undefined), null)));
  });
});
