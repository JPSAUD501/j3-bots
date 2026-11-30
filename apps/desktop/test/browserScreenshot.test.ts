// SPDX-License-Identifier: AGPL-3.0-or-later
import { CommandId, ServerOrigin } from "@j3-bots/contracts";
import * as Server from "@j3-bots/server/testing";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as NodeServices from "@effect/platform-node/NodeServices";
import type { ElectronApplication, Page } from "playwright-core";
import {
  fakeSite,
  launch,
  linkTo,
  mainWindow,
  openBrowser,
  pairFromLink,
  STEP,
} from "./electron.ts";

// A screenshot of the page in the desktop app's browser, from Ctrl+Shift+S:
// what the tab shows, or the whole page, copied, or saved where the person
// picks. Needs the web client built and a display (`xvfb-run`), as the smoke
// does. No real site is touched.

/** How tall the fake page is, in CSS pixels: well past the window. */
const TALL = 3000;
const TALL_PAGE = `<!doctype html><html><head><title>Tall Page</title></head>
<body style="margin:0"><div style="height:${TALL}px;background:linear-gradient(#c33,#33c)">Tall</div></body></html>`;

const decodeSize = Schema.decodeUnknownSync(
  Schema.Struct({ width: Schema.Number, height: Schema.Number }),
);

/** The size of the picture on the clipboard. */
const clipboardImage = (app: ElectronApplication) =>
  Effect.promise(() =>
    app.evaluate(async ({ clipboard, nativeImage }) => {
      const [item] = await clipboard.read();
      if (item === undefined || !item.types.includes("image/png")) return { width: 0, height: 0 };
      const blob = await item.getType("image/png");
      return nativeImage.createFromBuffer(Buffer.from(await blob.arrayBuffer())).getSize();
    }),
  ).pipe(Effect.map(decodeSize));

/** Opens the panel with Ctrl+Shift+S, picks `area`, and presses `button`. */
const shoot = (page: Page, area: "What you see" | "Whole page", button: "Copy" | "Save…") =>
  Effect.promise(async () => {
    await page.keyboard.press("Control+Shift+S");
    await page.getByText("Screenshot of this page").waitFor({ timeout: STEP });
    await page.getByRole("radio", { name: area }).click({ timeout: STEP });
    await page.getByRole("button", { name: button, exact: true }).click({ timeout: STEP });
  });

it.layer(Layer.mergeAll(Server.layer(Layer.empty), NodeServices.layer), {
  excludeTestServices: true,
})("a screenshot in the desktop app's browser", (it) => {
  it.effect(
    "copies what the tab shows and the whole page, and saves one where the person picks",
    () =>
      Effect.gen(function* () {
        const origin = yield* Server.origin;
        const bot = yield* (yield* Server.Bots).create({
          commandId: CommandId.make("shot-bot"),
          draft: { name: "Shot Bot", job: "" },
        });
        const { code } = yield* (yield* Server.Devices).startPairing;
        const fs = yield* FileSystem.FileSystem;
        const profile = yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-shot-" });
        const saved = `${yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-shot-saved-" })}/tall.png`;
        const server = yield* Schema.decodeEffect(ServerOrigin)(origin.origin);
        const site = yield* fakeSite(TALL_PAGE);

        const app = yield* launch(profile, [linkTo({ _tag: "pair", server, code })]);
        const main = yield* mainWindow(app);
        yield* pairFromLink(main);
        yield* Effect.promise(() =>
          main.getByText(bot.profile.name).first().click({ timeout: STEP }),
        );
        const page = yield* openBrowser(app, main);
        yield* Effect.promise(async () => {
          await page
            .getByRole("combobox", { name: "Search or type an address" })
            .first()
            .click({ timeout: STEP });
          await page.keyboard.insertText(`${site}/`);
          await page.keyboard.press("Enter");
          await page.getByRole("tab", { name: "Tall Page" }).first().waitFor({ timeout: STEP });
        });

        // What the tab shows: as wide as the page, shorter than it.
        yield* shoot(page, "What you see", "Copy");
        yield* Effect.promise(() =>
          page.getByRole("status").getByText("Screenshot copied").waitFor({ timeout: STEP }),
        );
        const shown = yield* clipboardImage(app);
        assert.isAbove(shown.height, 100);
        assert.isBelow(shown.height, TALL);

        // The whole page: all of its height.
        yield* shoot(page, "Whole page", "Copy");
        const whole = yield* clipboardImage(app).pipe(
          Effect.repeat({
            until: (size) => size.height !== shown.height,
            schedule: Schedule.spaced("100 millis"),
          }),
          Effect.timeout(STEP),
        );
        assert.isAtLeast(whole.height, TALL);
        // The page's own width: the tab's, less its scroll bar.
        assert.isAtMost(whole.width, shown.width);
        assert.isAbove(whole.width, shown.width - 40);

        // Saved where the person picks: the save dialog answers with a file of the test's.
        yield* Effect.promise(() =>
          app.evaluate(({ dialog }, saved) => {
            dialog.showSaveDialog = () => Promise.resolve({ canceled: false, filePath: saved });
          }, saved),
        );
        yield* shoot(page, "What you see", "Save…");
        yield* Effect.promise(() =>
          page.getByRole("status").getByText("Screenshot saved").waitFor({ timeout: STEP }),
        );
        const file = yield* fs.readFile(saved);
        // A PNG's signature.
        assert.deepStrictEqual([...file.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
      }),
    180_000,
  );
});
