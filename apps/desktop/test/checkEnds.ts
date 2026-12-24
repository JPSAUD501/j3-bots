// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- Electron runs as a child the check starts and reads, on a folder it makes and removes.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { sandboxInstalled } from "../scripts/sandbox.ts";
import { electronPath } from "./electron.ts";

// A check of the browser that Electron runs alone on a file of its own, which says what each of
// its cases ended as on stdout, one JSON object a line.

const decodeLine = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ check: Schema.String, end: Schema.Unknown })),
);

/** What each case of the check's main, `main` in this folder, ended as, by its name. */
export const checkEnds = (main: string) =>
  Effect.callback<Readonly<Record<string, unknown>>, string>((resume) => {
    const profile = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "j3-check-"));
    const electron = electronPath();
    const child = NodeChildProcess.spawn(
      electron,
      [
        NodePath.join(import.meta.dirname, main),
        ...(sandboxInstalled(electron) ? [] : ["--no-sandbox"]),
      ],
      {
        env: { ...process.env, J3_CHECK_PROFILE: profile },
        stdio: ["ignore", "pipe", "inherit"],
      },
    );
    let told = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      told += chunk;
    });
    // Once its output is read to the end, which its exit may come before.
    child.once("close", (code) => {
      NodeFS.rmSync(profile, { recursive: true, force: true });
      resume(
        code === 0
          ? Effect.succeed(
              Object.fromEntries(
                told
                  .split("\n")
                  // Chromium's own logging shares the stream.
                  .filter((line) => line.startsWith("{"))
                  .map((line) => {
                    const { check, end } = decodeLine(line);
                    return [check, end];
                  }),
              ),
            )
          : Effect.fail(`The check's Electron ended with ${String(code)}.`),
      );
    });
    return Effect.sync(() => child.kill());
  });
