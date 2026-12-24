// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- Electron runs as a child the check starts and reads, on a folder it makes and removes.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { sandboxInstalled } from "../scripts/sandbox.ts";
import { electronPath, STEP } from "./electron.ts";

// What a page asks before it is left (src/browser/pageDialogs.ts), on pages that try to stop it:
// alerts without end, a script that never does, a page that takes itself elsewhere meanwhile. Run
// by Electron alone (pageDialogs.main.ts), as each turns on what Chromium does and in what order.
// The window's own dialog, and a bot's answer to it, are browserPageDialogs.test.ts's.
// Needs a display (`xvfb-run`).

const decodeLine = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ check: Schema.String, end: Schema.Unknown })),
);

/** What each case of the check's main ended as, by its name. */
const ends = Effect.callback<Readonly<Record<string, unknown>>, string>((resume) => {
  const profile = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "j3-page-dialogs-check-"));
  const electron = electronPath();
  const child = NodeChildProcess.spawn(
    electron,
    [
      NodePath.join(import.meta.dirname, "pageDialogs.main.ts"),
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

it.live(
  "a page is left when the person says so, whatever it does to stay",
  () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* ends, {
        floods: { kinds: ["leave", "leave"], again: true, closes: true },
        diverts: "/bank",
        alerts: "hey",
        "hangs with nothing to ask": "/bank",
        "hangs, reload": { kind: "reload", path: "/draft" },
        "hangs, address": { kind: "leave", path: "/bank" },
        "rewrites its address, reload": { kind: "reload", path: "/rewrites?left" },
        "rewrites its address, address": { kind: "leave", path: "/bank" },
        "rewrites its address, link": { kind: "leave", path: "/bank" },
        "rewrites its address, reloaded all the same": null,
        "sends a form": { holds: true, may: false },
        "goes to a file, still loading": "Again?",
        "is busy": { heading: "https://shop.test/bank", after: null },
        "back twice, 0 ms apart": "/plain",
        "back twice, 300 ms apart": "/plain",
        "hangs, asked again and again": "/bank",
        "hangs, stopped": { told: "dropped", heading: null },
        "speaks as it opens": "/speaks",
        "closes itself": "leave",
        "a frame loads": false,
        "a sandboxed frame speaks": { kind: "alert", site: "", embedded: true },
        "was on its way": true,
        "another address, on its way": true,
        "goes elsewhere instead": false,
        "asked with no one there": {
          draft: true,
          hung: true,
          shown: null,
          plain: false,
          stillAsks: true,
        },
      });
    }),
  STEP * 4,
);
