// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { launch, mainWindow, STEP } from "./electron.ts";

// The app's window whose page's process ended, as when the system runs out of
// memory: it comes back by itself on what it showed, once, and asks the
// person after that. Needs the web client built and a display (`xvfb-run`).

const PAGE = "/rooms/launch";

it.layer(NodeServices.layer, { excludeTestServices: true })("a window whose page crashed", (it) => {
  it.effect(
    "comes back by itself where it was, and asks when that did not last",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const profile = yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-window-" });
        const app = yield* launch(profile);
        const main = yield* mainWindow(app);
        yield* Effect.promise(() => main.getByRole("button").first().waitFor({ timeout: STEP }));
        yield* Effect.promise(() =>
          main.evaluate((page) => window.history.pushState(null, "", page), PAGE),
        );

        /** Ends the window's page's process; answers the page it is back on, and how often the person was asked. */
        const crash = Effect.promise(() =>
          app.evaluate(({ BrowserWindow, dialog }, page) => {
            const contents = BrowserWindow.getAllWindows()
              .map((window) => window.webContents)
              .find((each) => new URL(each.getURL()).pathname === page);
            if (contents === undefined) throw new Error("The window is not on its page.");
            let asked = 0;
            Object.assign(dialog, {
              // The person answers "Open again".
              showMessageBox: () => {
                asked += 1;
                return Promise.resolve({ response: 0, checkboxChecked: false });
              },
            });
            return new Promise<{ page: string; asked: number }>((resolve) => {
              contents.once("did-finish-load", () =>
                resolve({ page: new URL(contents.getURL()).pathname, asked }),
              );
              contents.forcefullyCrashRenderer();
            });
          }, PAGE),
        ).pipe(Effect.timeout(STEP));

        assert.deepStrictEqual(yield* crash, { page: PAGE, asked: 0 });
        assert.deepStrictEqual(yield* crash, { page: PAGE, asked: 1 });
      }),
    120_000,
  );
});
