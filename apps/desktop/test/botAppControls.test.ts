// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- Electron runs as a child the check starts and reads, on a folder it makes and removes.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { assert, describe, it } from "@effect/vitest";
import { botAppDocument } from "@j3-bots/client-runtime/presentation";
import { appStyleVariables } from "@j3-bots/design-tokens";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { sandboxInstalled } from "../scripts/sandbox.ts";
import { electronPath, STEP } from "./electron.ts";

// A bot app's buttons and fields read as its page does (`botAppDocument`'s base style): Chromium
// gives a control the system's font and text color, not the page's, unless the page says
// otherwise. Drawn by Electron on its own (botAppControls.main.ts), in the light theme as the
// prelude sets it, with no host to talk to. Needs a display (`xvfb-run`), as the smoke does.

const Drawn = Schema.Struct({
  color: Schema.String,
  fontFamily: Schema.String,
  fontSize: Schema.String,
});
const decodeTold = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Record(Schema.String, Drawn)),
);

/** The color an app's own rule gives a button, which the base style must leave alone. */
const OWN = "rgb(1, 2, 3)";

const theme = Object.entries(appStyleVariables("light", "pointer"))
  .map(([name, value]) => `${name}:${value}`)
  .join(";");

const appPage = botAppDocument({
  html:
    `<style>:root{color-scheme:light;${theme}} #own{color:${OWN}}</style>` +
    '<button id="bare">Add</button><input id="field" value="Milk">' +
    '<select id="choice"><option>Milk</option></select><textarea id="note">Milk</textarea>' +
    '<button id="own">Add</button>',
});

/** Draws the document and reads what each element took. */
const drawn = Effect.callback<ReadonlyMap<string, typeof Drawn.Type>, string>((resume) => {
  const folder = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "j3-app-check-"));
  const page = NodePath.join(folder, "app.html");
  NodeFS.writeFileSync(page, appPage ?? "");
  const electron = electronPath();
  const child = NodeChildProcess.spawn(
    electron,
    [
      NodePath.join(import.meta.dirname, "botAppControls.main.ts"),
      ...(sandboxInstalled(electron) ? [] : ["--no-sandbox"]),
    ],
    {
      env: {
        ...process.env,
        J3_CHECK_PAGE: page,
        J3_CHECK_PROFILE: NodePath.join(folder, "profile"),
      },
      stdio: ["ignore", "pipe", "inherit"],
    },
  );
  let out = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    out += chunk;
  });
  child.once("exit", (code) => {
    NodeFS.rmSync(folder, { recursive: true, force: true });
    // Chromium's own logging shares the stream.
    const told = out.split("\n").find((line) => line.startsWith("{"));
    resume(
      code === 0 && told !== undefined
        ? Effect.succeed(new Map(Object.entries(decodeTold(told))))
        : Effect.fail(`The app check's Electron ended with ${String(code)}.`),
    );
  });
  return Effect.sync(() => child.kill());
});

describe("a bot app's controls", () => {
  it.live(
    "take the page's font and text color, unless the app gives them its own",
    () =>
      Effect.gen(function* () {
        assert.isNotNull(appPage);
        const told = yield* drawn;
        const body = told.get("body");
        assert.isDefined(body);
        for (const id of ["bare", "field", "choice", "note"]) {
          assert.deepStrictEqual(told.get(id), body, id);
        }
        assert.strictEqual(told.get("own")?.color, OWN);
      }),
    STEP,
  );
});
