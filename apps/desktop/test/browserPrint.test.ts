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
import type { ElectronApplication } from "playwright-core";
import {
  fakeSite,
  launch,
  linkTo,
  mainWindow,
  openBrowser,
  pairFromLink,
  STEP,
} from "./electron.ts";

// The print preview of the desktop app's browser, from Ctrl+P: the page as it
// prints, drawn by Chromium's PDF viewer, its pages counted, the pages picked
// by range, and the PDF saved where the person picks. Needs the web client
// built and a display (`xvfb-run`), as the smoke does. No real site is
// touched, and no printer: the machines that run this have none.

/** Five pages, each one a page of its own when printed. */
const PAGES = 5;
const PAGED = `<!doctype html><html><head><title>Paged Page</title></head><body>${Array.from(
  { length: PAGES },
  (_, index) => `<section style="break-after:page">Page ${index + 1}</section>`,
).join("")}</body></html>`;

/** Whether a view shows the preview's pages, at the address only the preview's session answers. */
const previewShown = (app: ElectronApplication) =>
  Effect.promise(() =>
    app.evaluate(({ webContents }) =>
      webContents
        .getAllWebContents()
        .some((each) => !each.isDestroyed() && each.getURL().startsWith("https://print.preview/")),
    ),
  );

/** Waits until the preview's pages are shown, or are gone. */
const untilPreview = (app: ElectronApplication, shown: boolean) =>
  previewShown(app).pipe(
    Effect.repeat({ until: (now) => now === shown, schedule: Schedule.spaced("100 millis") }),
    Effect.timeout(STEP),
  );

it.layer(Layer.mergeAll(Server.layer(Layer.empty), NodeServices.layer), {
  excludeTestServices: true,
})("the print preview of the desktop app's browser", (it) => {
  it.effect(
    "shows the page as it prints, picks pages by range, and saves them as a PDF",
    () =>
      Effect.gen(function* () {
        const origin = yield* Server.origin;
        const bot = yield* (yield* Server.Bots).create({
          commandId: CommandId.make("print-bot"),
          draft: { name: "Print Bot", job: "" },
        });
        const { code } = yield* (yield* Server.Devices).startPairing;
        const fs = yield* FileSystem.FileSystem;
        const profile = yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-print-" });
        const saved = `${yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-print-saved-" })}/paged.pdf`;
        const server = yield* Schema.decodeEffect(ServerOrigin)(origin.origin);
        const site = yield* fakeSite(PAGED);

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
          await page.getByRole("tab", { name: "Paged Page" }).first().waitFor({ timeout: STEP });
        });

        // Ctrl+P: the preview, with every page counted and drawn.
        yield* Effect.promise(async () => {
          await page.keyboard.press("Control+P");
          await page.getByRole("dialog", { name: "Print" }).waitFor({ timeout: STEP });
          await page.getByText(`${PAGES} pages`, { exact: true }).waitFor({ timeout: STEP });
        });
        yield* untilPreview(app, true);

        // A range past the last page is refused; one within it counts its pages.
        yield* Effect.promise(async () => {
          await page.getByLabel("Pages", { exact: true }).selectOption("custom", { timeout: STEP });
          const ranges = page.getByRole("textbox", { name: "Pages to print" });
          await ranges.fill("9", { timeout: STEP });
          await page
            .getByRole("alert")
            .getByText(`Use pages between 1 and ${PAGES}.`)
            .waitFor({ timeout: STEP });
          await ranges.fill("1, 4-5", { timeout: STEP });
          await page.getByText("3 pages", { exact: true }).waitFor({ timeout: STEP });
        });

        // Saved where the person picks: the save dialog answers with a file of the test's.
        yield* Effect.promise(() =>
          app.evaluate(({ dialog }, saved) => {
            dialog.showSaveDialog = () => Promise.resolve({ canceled: false, filePath: saved });
          }, saved),
        );
        yield* Effect.promise(() =>
          page.getByRole("button", { name: "Save", exact: true }).click({ timeout: STEP }),
        );
        yield* untilPreview(app, false);
        const file = yield* fs
          .readFile(saved)
          .pipe(Effect.retry(Schedule.spaced("100 millis")), Effect.timeout(STEP));
        const text = Buffer.from(file).toString("latin1");
        assert.isTrue(text.startsWith("%PDF-"));
        // The pages picked, and only those.
        assert.strictEqual(text.match(/\/Type\s*\/Page\b(?!s)/g)?.length, 3);

        // Opened again, the pages picked are all of them; Escape closes it.
        yield* Effect.promise(async () => {
          await page.keyboard.press("Control+P");
          await page.getByText(`${PAGES} pages`, { exact: true }).waitFor({ timeout: STEP });
          await page.keyboard.press("Escape");
          await page
            .getByRole("dialog", { name: "Print" })
            .waitFor({ state: "hidden", timeout: STEP });
        });
        yield* untilPreview(app, false);
      }),
    180_000,
  );
});
