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

// Saving a page of the desktop app's browser, and showing its source: Ctrl+S
// saves it with its files where the person picks, the page's menu saves it
// as one MHTML file, and Ctrl+U opens its source in a new tab. Needs the web
// client built and a display (`xvfb-run`), as the smoke does. No real site
// is touched.

const PAGE = `<!doctype html><html><head><title>Saved Page</title></head>
<body style="margin:0"><p style="height:200px;margin:0">Kept word</p>
<iframe src="/frame" style="width:300px;height:100px"></iframe></body></html>`;
const FRAME = `<!doctype html><html><body>Framed word</body></html>`;

/** Whether the file at `file` holds every one of `words`, once it is there. */
const savedWith = (file: string, words: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    return yield* fs.readFileString(file).pipe(
      Effect.flatMap((text) =>
        words.every((word) => text.includes(word)) ? Effect.succeed(text) : Effect.fail("short"),
      ),
      Effect.retry(Schedule.spaced("100 millis")),
      Effect.timeout(STEP),
    );
  });

/** The save dialog answers with `file`, as if the person picked it. */
const savesTo = (app: ElectronApplication, file: string) =>
  Effect.promise(() =>
    app.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = () => Promise.resolve({ canceled: false, filePath: file });
    }, file),
  );

/** The text of the page whose address is `url`, once a tab shows it. */
const textAt = (app: ElectronApplication, url: string) =>
  Effect.promise(() =>
    app.evaluate(
      ({ webContents }, url) =>
        webContents
          .getAllWebContents()
          .find((each) => each.getURL() === url && !each.isDestroyed())
          ?.executeJavaScript("document.body.innerText") ?? null,
      url,
    ),
  ).pipe(
    Effect.flatMap((text) =>
      typeof text === "string" && text !== "" ? Effect.succeed(text) : Effect.fail("none"),
    ),
    Effect.retry(Schedule.spaced("100 millis")),
    Effect.timeout(STEP),
  );

const decodeEvaluated = Schema.decodeUnknownSync(
  Schema.Struct({ result: Schema.Struct({ value: Schema.String }) }),
);

/**
 * The text of the source tab of the page at `url`, once it shows it. Chromium
 * runs no script on a source page, so `executeJavaScript` never answers there;
 * it is read over the tab's debugger, which the app keeps attached.
 */
const sourceOf = (app: ElectronApplication, url: string) =>
  Effect.promise(() =>
    app.evaluate(async ({ webContents }, url) => {
      const contents = webContents
        .getAllWebContents()
        .find((each) => each.getURL() === `view-source:${url}` && !each.isDestroyed());
      if (contents === undefined || !contents.debugger.isAttached()) return null;
      return contents.debugger.sendCommand("Runtime.evaluate", {
        expression: "document.body?.innerText ?? ''",
        returnByValue: true,
      });
    }, url),
  ).pipe(
    Effect.flatMap((answer) =>
      answer === null ? Effect.fail("none") : Effect.succeed(decodeEvaluated(answer).result.value),
    ),
    Effect.flatMap((text) => (text === "" ? Effect.fail("empty") : Effect.succeed(text))),
    Effect.retry(Schedule.spaced("100 millis")),
    Effect.timeout(STEP),
  );

it.layer(Layer.mergeAll(Server.layer(Layer.empty), NodeServices.layer), {
  excludeTestServices: true,
})("saving a page and its source in the desktop app's browser", (it) => {
  it.effect(
    "saves the page with its files and as one file, and opens its source in a new tab",
    () =>
      Effect.gen(function* () {
        const origin = yield* Server.origin;
        const bot = yield* (yield* Server.Bots).create({
          commandId: CommandId.make("save-bot"),
          draft: { name: "Save Bot", job: "" },
        });
        const { code } = yield* (yield* Server.Devices).startPairing;
        const fs = yield* FileSystem.FileSystem;
        const profile = yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-save-" });
        const saved = yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-saved-" });
        const server = yield* Schema.decodeEffect(ServerOrigin)(origin.origin);
        const site = yield* fakeSite((path) => (path === "/frame" ? FRAME : PAGE));
        const url = `${site}/`;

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
          await page.keyboard.insertText(url);
          await page.keyboard.press("Enter");
          await page.getByRole("tab", { name: "Saved Page" }).first().waitFor({ timeout: STEP });
        });
        yield* textAt(app, url);

        // Ctrl+S: the page, with its frame among its files in a folder beside it.
        yield* savesTo(app, `${saved}/complete.html`);
        yield* Effect.promise(() => page.keyboard.press("Control+S"));
        yield* savedWith(`${saved}/complete.html`, ["Kept word"]);
        const files = yield* fs.readDirectory(`${saved}/complete_files`);
        const framed = yield* Effect.forEach(files, (file) =>
          fs.readFileString(`${saved}/complete_files/${file}`),
        );
        assert.isTrue(
          framed.some((text) => text.includes("Framed word")),
          files.join(", "),
        );

        // The page's menu: Save as…, with a name ending in .mhtml, is one file with the frame in it.
        yield* savesTo(app, `${saved}/single.mhtml`);
        yield* Effect.promise(() =>
          app.evaluate(({ webContents }, url) => {
            const contents = webContents
              .getAllWebContents()
              .find((each) => each.getURL() === url && !each.isDestroyed());
            for (const type of ["mouseDown", "mouseUp"] as const) {
              contents?.sendInputEvent({ type, x: 20, y: 20, button: "right", clickCount: 1 });
            }
          }, url),
        );
        yield* Effect.promise(() =>
          page.getByRole("menuitem", { name: "Save as…", exact: true }).click({ timeout: STEP }),
        );
        yield* savedWith(`${saved}/single.mhtml`, ["MIME-Version", "Kept word", "Framed word"]);

        // Ctrl+U: the page's source, in a new tab in front.
        yield* Effect.promise(() => page.keyboard.press("Control+U"));
        const source = yield* sourceOf(app, url);
        assert.include(source, "<title>Saved Page</title>");
        yield* Effect.promise(() =>
          page.getByRole("tab", { name: "Saved Page", selected: false }).waitFor({ timeout: STEP }),
        );
      }),
    180_000,
  );
});
