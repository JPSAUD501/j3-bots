// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- A fake harness is a program of its own, written to a temporary folder for one test.
import * as NodeFs from "node:fs/promises";
import * as NodeOs from "node:os";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import type { HarnessLaunch } from "./model.ts";

/** What every fake harness starts with: a message in and out by the line, and a note of all it was given. */
const PRELUDE = `
const fs = require("node:fs");
const say = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
const note = (what) => fs.appendFileSync(process.env.FAKE_NOTES, JSON.stringify(what) + "\\n");
const listen = (onMessage) =>
  require("node:readline")
    .createInterface({ input: process.stdin })
    .on("line", (line) => {
      const message = JSON.parse(line);
      note(message);
      onMessage(message);
    });
note({ args: process.argv.slice(2), cwd: process.cwd() });
`;

/**
 * A harness that is `script`, run by this Node as a program: it needs a
 * system that runs a script by its first line, so not Windows.
 */
export const fakeHarness = Effect.fn("fakeHarness")(function* (input: {
  readonly harness: HarnessLaunch["harness"];
  readonly script: string;
}) {
  const root = yield* Effect.acquireRelease(
    Effect.promise(() => NodeFs.mkdtemp(NodePath.join(NodeOs.tmpdir(), "fake-harness-"))),
    (made) => Effect.promise(() => NodeFs.rm(made, { recursive: true, force: true })),
  );
  const command = NodePath.join(root, "harness");
  const notes = NodePath.join(root, "notes");
  yield* Effect.promise(async () => {
    await NodeFs.writeFile(notes, "");
    await NodeFs.writeFile(command, `#!${process.execPath}\n${PRELUDE}${input.script}`, {
      mode: 0o700,
    });
  });
  const launch: HarnessLaunch = {
    harness: input.harness,
    command,
    launchArguments: [],
    environment: new Map([["FAKE_NOTES", Redacted.make(notes)]]),
  };
  return {
    launch,
    folder: NodePath.join(root, "sessions"),
    /** All it was given so far, one line each, as JSON. */
    notes: Effect.promise(() => NodeFs.readFile(notes, "utf8")).pipe(
      Effect.map((text) => text.split("\n").filter((line) => line !== "")),
    ),
    /** What is left in the folder of its conversations. */
    left: Effect.promise(() => NodeFs.readdir(NodePath.join(root, "sessions"))),
  };
});
