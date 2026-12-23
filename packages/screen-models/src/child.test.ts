// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { startChild } from "./child.ts";
import { fakeHarness } from "./fakeHarness.ts";

/** Starts a process of its own that ignores the end of everything, and says its id. */
const PARENT = `
const child = require("node:child_process").spawn(process.execPath,
  ["-e", 'process.on("SIGTERM", () => {}); process.stdout.write("up"); setInterval(() => {}, 1000)'],
  { stdio: ["ignore", "pipe", "ignore"] });
child.stdout.once("data", () => say({ pid: child.pid }));
process.stdin.resume();
process.stdin.on("end", () => process.exit(0));
`;

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe.skipIf(process.platform === "win32")("a harness's process", () => {
  it.live("ends with everything it started when the scope closes", () =>
    Effect.gen(function* () {
      const fake = yield* fakeHarness({ harness: "codex", script: PARENT });
      const said = yield* Deferred.make<unknown>();
      const pid = yield* Effect.gen(function* () {
        yield* startChild({
          launch: fake.launch,
          args: [],
          environment: {},
          cwd: process.cwd(),
          onMessage: (message) => void Deferred.doneUnsafe(said, Effect.succeed(message)),
          onEnded: () => undefined,
        });
        const message = yield* Deferred.await(said);
        assert.isObject(message);
        const { pid } = Object.assign({ pid: 0 }, message);
        assert.isTrue(alive(pid));
        return pid;
      }).pipe(Effect.scoped);
      assert.isFalse(alive(pid));
    }).pipe(Effect.scoped),
  );
});
