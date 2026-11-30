// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- Electron runs as a child the check starts and reads, on a folder it makes and removes.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { assert, describe, it } from "@effect/vitest";
import { UBLOCK_ORIGIN_LITE } from "@j3-bots/browser/extensions";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { sandboxInstalled } from "../scripts/sandbox.ts";
import { electronPath, STEP } from "./electron.ts";

// An extension's popup settles at its size (src/browser/popupFit.ts): uBlock Origin Lite's, as
// the browser's window opens it, run by Electron on its own (extensionPopup.main.ts) at the
// display scales people use. Its page is opened, then made taller than a popup may be, then put
// back, and each time the popup takes at most two sizes, one for its content and one for the
// scrollbar it keeps while its content is beyond the most, and then holds. Sized as the page
// asked, without the popup's style, it went between two widths every frame at 125% and never
// settled. The desktop smoke's Playwright cannot watch this: it emulates focus on every page
// it drives, which counts a page as captured, and a captured page's size reports stop
// (`EmulationHandler::SetFocusEmulationEnabled` and `WebContentsImpl::GetPreferredSize`,
// **Read** at Chromium ceb0caaad899b1fa84dab5848551b2b568aacc6e).
// Needs the bundled extensions installed and a display (`xvfb-run`), as the smoke does.

const Bounds = Schema.Struct({
  x: Schema.Finite,
  y: Schema.Finite,
  width: Schema.Finite,
  height: Schema.Finite,
});
type Bounds = typeof Bounds.Type;

const Line = Schema.Union([
  Schema.Struct({
    step: Schema.Literals(["open", "taller", "back", "done"]),
    area: Schema.Struct({ width: Schema.Finite, height: Schema.Finite }),
    button: Schema.Struct({ right: Schema.Finite, top: Schema.Finite }),
  }),
  Schema.Struct({ bounds: Bounds }),
  Schema.Struct({ shown: Schema.Literal(true) }),
]);
const decodeLine = Schema.decodeUnknownSync(Schema.fromJsonString(Line));

/** The most sizes a popup takes for one change of its content. */
const SIZES_AT_MOST = 2;

/** What the check's main told: whether the popup was shown, and the bounds it took in each step. */
/** Where the popup may be in a step: the right edge it keeps to and the most it may be tall. */
interface Place {
  readonly right: number;
  readonly tallest: number;
}

interface Told {
  readonly shown: boolean;
  readonly steps: ReadonlyMap<string, { readonly place: Place; readonly bounds: Array<Bounds> }>;
}

/** Runs the check's main at `scale` and reads what it tells, until it is done. */
const popupAt = (scale: number) =>
  Effect.callback<Told, string>((resume) => {
    const profile = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "j3-popup-check-"));
    const electron = electronPath();
    const child = NodeChildProcess.spawn(
      electron,
      [
        NodePath.join(import.meta.dirname, "extensionPopup.main.ts"),
        `--force-device-scale-factor=${scale}`,
        ...(sandboxInstalled(electron) ? [] : ["--no-sandbox"]),
      ],
      {
        env: {
          ...process.env,
          J3_CHECK_EXTENSION: NodePath.join(
            import.meta.dirname,
            "..",
            "bundled-extensions",
            UBLOCK_ORIGIN_LITE.id,
          ),
          J3_CHECK_PROFILE: profile,
        },
        stdio: ["ignore", "pipe", "inherit"],
      },
    );
    let shown = false;
    let step = "before";
    const steps = new Map<string, { readonly place: Place; readonly bounds: Array<Bounds> }>();
    let rest = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      const lines = (rest + chunk).split("\n");
      rest = lines.pop() ?? "";
      for (const text of lines) {
        // Chromium's own logging shares the stream.
        if (!text.startsWith("{")) continue;
        const line = decodeLine(text);
        if ("step" in line) {
          step = line.step;
          steps.set(step, {
            place: {
              // Its button's, or the window's, whichever is further left.
              right: Math.min(line.button.right, line.area.width),
              tallest: Math.min(600, line.area.height - line.button.top),
            },
            bounds: [],
          });
        } else if ("shown" in line) shown = true;
        else steps.get(step)?.bounds.push(line.bounds);
      }
    });
    child.once("exit", (code) => {
      NodeFS.rmSync(profile, { recursive: true, force: true });
      resume(
        code === 0 && steps.has("done")
          ? Effect.succeed({ shown, steps })
          : Effect.fail(`The popup check's Electron ended with ${String(code)}.`),
      );
    });
    return Effect.sync(() => child.kill());
  });

const boundsIn = (told: Told, step: string) => told.steps.get(step)?.bounds ?? [];
const placeIn = (told: Told, step: string) => told.steps.get(step)?.place;
const lastIn = (told: Told, step: string) => boundsIn(told, step).at(-1);

describe("an extension's popup", () => {
  for (const scale of [1, 1.25, 1.5]) {
    it.live(
      `settles at its size at ${scale * 100}%`,
      () =>
        Effect.gen(function* () {
          const told = yield* popupAt(scale);
          assert.isTrue(told.shown);
          for (const step of ["open", "taller", "back"]) {
            const sizes = boundsIn(told, step);
            assert.isAtLeast(sizes.length, 1, `${step}: no size`);
            assert.isAtMost(sizes.length, SIZES_AT_MOST, `${step}: ${JSON.stringify(sizes)}`);
          }
          const open = lastIn(told, "open");
          const taller = lastIn(told, "taller");
          const opened = placeIn(told, "open");
          const tall = placeIn(told, "taller");
          assert.isDefined(open);
          assert.isDefined(taller);
          assert.isDefined(opened);
          assert.isDefined(tall);
          // Under its button, and as tall as a popup may be in the window.
          assert.strictEqual(open.x + open.width, opened.right);
          assert.strictEqual(taller.height, tall.tallest);
          assert.strictEqual(taller.x + taller.width, tall.right);
          // Back to the size it opened at.
          assert.deepStrictEqual(lastIn(told, "back"), open);
        }),
      STEP * 2,
    );
  }
});
