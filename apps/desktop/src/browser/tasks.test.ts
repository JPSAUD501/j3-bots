// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { tasksOf } from "./tasks.ts";

const metric = (
  pid: number,
  type: "Browser" | "Tab" | "Utility" | "GPU" | "Zygote",
  workingSetSize: number,
  name?: string,
) => ({
  pid,
  type,
  ...(name === undefined ? {} : { name }),
  memory: { workingSetSize, peakWorkingSetSize: workingSetSize },
  cpu: { percentCPUUsage: 1.5, idleWakeupsPerSecond: 0 },
});

describe("tasksOf", () => {
  it("names each process by the pages in it, the browser's own first", () => {
    const tasks = tasksOf(
      [
        metric(30, "Utility", 900, "Network Service"),
        metric(20, "Tab", 5_000),
        metric(10, "Browser", 100),
        metric(40, "Tab", 7_000),
        metric(50, "Tab", 300),
      ],
      [
        { pid: 20, kind: "tab", name: "News" },
        { pid: 20, kind: "tab", name: "Mail" },
        { pid: 40, kind: "extension", name: "Reader" },
        { pid: 40, kind: "tab", name: "Docs" },
        { pid: 50, kind: "app", name: "" },
      ],
    );
    assert.deepStrictEqual(
      tasks.map(({ pid, kind, names, endable }) => ({ pid, kind, names, endable })),
      [
        { pid: 10, kind: "browser", names: [], endable: false },
        { pid: 50, kind: "app", names: [], endable: false },
        { pid: 20, kind: "tab", names: ["News", "Mail"], endable: true },
        { pid: 40, kind: "extension", names: ["Reader", "Docs"], endable: false },
        { pid: 30, kind: "utility", names: ["Network Service"], endable: false },
      ],
    );
  });

  it("lists a renderer with no page it knows as another process, which cannot be ended", () => {
    const [task] = tasksOf([metric(60, "Tab", 100)], []);
    assert.strictEqual(task?.kind, "other");
    assert.strictEqual(task?.endable, false);
  });
});
