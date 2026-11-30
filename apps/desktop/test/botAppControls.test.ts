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

// A bot app's buttons and fields read as its page does (`botAppDocument`'s base style). Chromium
// gives a control the system's font and colors, not the page's: a field an app left bare kept
// them in either theme, and a button it gave only a dark background had a black label on it.
// Drawn by Electron on its own (botAppControls.main.ts), in each theme as the prelude sets it,
// with no host to talk to. Each token's color is read from an element that takes it, as the
// browser resolves it. Needs a display (`xvfb-run`), as the smoke does.

const Drawn = Schema.Struct({
  color: Schema.String,
  background: Schema.String,
  border: Schema.String,
  fontFamily: Schema.String,
  fontSize: Schema.String,
  placeholder: Schema.String,
});
type Drawn = typeof Drawn.Type;
const decodeTold = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Record(Schema.String, Drawn)),
);

/** The color an app's own rule gives a button, which the base style must leave alone. */
const OWN = "rgb(1, 2, 3)";

/** The tokens the check compares with, each on an element of its own. */
const TOKENS = [
  "--color-text-primary",
  "--color-text-tertiary",
  "--color-text-inverse",
  "--color-background-primary",
  "--color-background-inverse",
  "--color-border-primary",
];

const appPage = (theme: "light" | "dark") =>
  botAppDocument({
    html:
      `<style>:root{color-scheme:${theme};${Object.entries(appStyleVariables(theme, "pointer"))
        .map(([name, value]) => `${name}:${value}`)
        .join(";")}}` +
      // A dark background and nothing else, as a bot may give its main button.
      `#dark{background:var(--color-text-primary)} #own{color:${OWN}}</style>` +
      TOKENS.map((token) => `<i id="${token}" style="color:var(${token})"></i>`).join("") +
      '<button id="bare">Add</button><button id="dark">Add</button><button id="own">Add</button>' +
      '<input id="field" placeholder="Milk"><select id="choice"><option>Milk</option></select>' +
      '<textarea id="note" placeholder="Milk"></textarea>',
  });

/** Draws the document in `theme` and reads what each element took. */
const drawnIn = (theme: "light" | "dark") =>
  Effect.callback<ReadonlyMap<string, Drawn>, string>((resume) => {
    const folder = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "j3-app-check-"));
    const page = NodePath.join(folder, "app.html");
    NodeFS.writeFileSync(page, appPage(theme) ?? "");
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
  for (const theme of ["light", "dark"] as const) {
    it.live(
      `take the theme's type and colors in the ${theme} theme, unless the app gives its own`,
      () =>
        Effect.gen(function* () {
          const told = yield* drawnIn(theme);
          const get = (id: string) => {
            const drawn = told.get(id);
            assert.isDefined(drawn, id);
            return drawn;
          };
          const token = (name: string) => get(name).color;
          const type = (drawn: Drawn) => [drawn.fontFamily, drawn.fontSize];
          const body = get("body");

          const bare = get("bare");
          assert.deepStrictEqual(type(bare), type(body));
          assert.strictEqual(bare.color, token("--color-text-inverse"));
          assert.strictEqual(bare.background, token("--color-background-inverse"));

          // Given only a dark background, its label stays the inverse text, not black.
          const dark = get("dark");
          assert.strictEqual(dark.background, token("--color-text-primary"));
          assert.strictEqual(dark.color, token("--color-text-inverse"));
          assert.notStrictEqual(dark.color, dark.background);

          for (const id of ["field", "choice", "note"]) {
            const field = get(id);
            assert.deepStrictEqual(type(field), type(body), id);
            assert.strictEqual(field.color, token("--color-text-primary"), id);
            assert.strictEqual(field.background, token("--color-background-primary"), id);
            assert.strictEqual(field.border, token("--color-border-primary"), id);
          }
          assert.strictEqual(get("field").placeholder, token("--color-text-tertiary"));
          assert.strictEqual(get("note").placeholder, token("--color-text-tertiary"));

          assert.strictEqual(get("own").color, OWN);
        }),
      STEP,
    );
  }
});
