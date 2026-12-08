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
  pressInPage,
  STEP,
} from "./electron.ts";
import { makePdf } from "./pageFiles.ts";

// Saving a page of the desktop app's browser, and showing its source: Ctrl+S
// saves it with its files where the person picks, the page's menu saves it
// as one MHTML file, Ctrl+U opens its source in a new tab, and a PDF is saved
// as the PDF it is. A page that takes Ctrl+S for itself keeps it, as in
// Chrome, while Ctrl+T stays the browser's; Alt+D and Ctrl+PgUp from the page
// work as in Chrome. A key a page leaves acts once, never again through the
// app's menu: Ctrl+R reloads once, F11 fills the screen, hiding the tabs, and
// Ctrl+W there closes the tab, not the window; and a document the page keys' preload does
// not run in, after one it ran in, leaves the browser its keys; and a page
// busy past the browser's wait has its key acted on once, by the browser. Needs the web
// client built and a display (`xvfb-run`), as the smoke does. No real site is
// touched.

const PAGE = `<!doctype html><html><head><title>Saved Page</title></head>
<body style="margin:0"><p style="height:200px;margin:0">Kept word</p>
<iframe src="/frame" style="width:300px;height:100px"></iframe></body></html>`;
const FRAME = `<!doctype html><html><body>Framed word</body></html>`;
/** A site's editor that takes every Ctrl shortcut for itself but Ctrl+U, and says which it heard. */
const EDITOR = `<!doctype html><html><head><title>Editor</title></head>
<body><p id="heard">Heard:</p><script>
addEventListener("keydown", (event) => {
  if (!event.ctrlKey || event.key === "u") return;
  event.preventDefault();
  document.getElementById("heard").textContent += " " + event.key;
});
</script></body></html>`;

/** A document whose policy sandboxes it, which Chromium runs no preload in. */
const SANDBOXED = {
  type: "text/html",
  body: `<!doctype html><html><head><title>Sandboxed</title></head><body>Sandboxed page</body></html>`,
  headers: { "content-security-policy": "sandbox" },
};
/** A page that is busy for a second on Ctrl+R, past the time the browser waits, then leaves it. */
const BUSY = `<!doctype html><html><head><title>Busy</title></head><body>Busy page<script>
addEventListener("keydown", (event) => {
  if (!event.ctrlKey || event.key !== "r") return;
  const until = Date.now() + 1000;
  while (Date.now() < until);
});
</script></body></html>`;
/** A page that leaves every key to the browser. */
const PLAIN = `<!doctype html><html><head><title>Plain</title></head><body>Plain page</body></html>`;

/** Whether the browser's windows fill the screen, one for each. */
const browserFullScreen = (app: ElectronApplication) =>
  Effect.promise(() =>
    app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .filter(
          (window) =>
            !window.isDestroyed() &&
            URL.parse(window.webContents.getURL())?.pathname === "/browser",
        )
        .map((window) => window.isFullScreen()),
    ),
  );

/** Whether the file at `file` holds every one of `words`, once it is there. */
const savedWith = (file: string, words: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    return yield* fs.readFileString(file).pipe(
      Effect.filterOrFail(
        (text) => words.every((word) => text.includes(word)),
        () => "short",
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
    Effect.filterOrFail(
      (text): text is string => typeof text === "string" && text !== "",
      () => "none",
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
    Effect.filterOrFail(
      (text) => text !== "",
      () => "empty",
    ),
    Effect.retry(Schedule.spaced("100 millis")),
    Effect.timeout(STEP),
  );

it.layer(Layer.mergeAll(Server.layer(Layer.empty), NodeServices.layer), {
  excludeTestServices: true,
})("saving a page and its source in the desktop app's browser", (it) => {
  it.effect(
    "saves the page with its files and as one file, shows its source, and leaves a site its keys",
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
        const pdf = makePdf(["A saved PDF."]);
        let plainLoads = 0;
        let busyLoads = 0;
        const site = yield* fakeSite((path) => {
          if (path === "/sandboxed") return SANDBOXED;
          if (path === "/busy") {
            busyLoads += 1;
            return BUSY;
          }
          if (path === "/plain") {
            plainLoads += 1;
            return PLAIN;
          }
          return path === "/frame"
            ? FRAME
            : path === "/editor"
              ? EDITOR
              : path === "/doc.pdf"
                ? { type: "application/pdf", body: pdf }
                : PAGE;
        });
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

        // A PDF: Ctrl+S saves the PDF itself, not the viewer's page.
        yield* Effect.promise(async () => {
          await page
            .getByRole("combobox", { name: "Search or type an address" })
            .first()
            .click({ timeout: STEP });
          await page.keyboard.insertText(`${site}/doc.pdf`);
          await page.keyboard.press("Enter");
          await page.getByRole("tab", { name: "doc.pdf" }).first().waitFor({ timeout: STEP });
        });
        yield* savesTo(app, `${saved}/doc.pdf`);
        yield* Effect.promise(() => page.keyboard.press("Control+S"));
        const kept = yield* fs.readFile(`${saved}/doc.pdf`).pipe(
          Effect.filterOrFail(
            (bytes) => bytes.length === pdf.length,
            () => "short",
          ),
          Effect.retry(Schedule.spaced("100 millis")),
          Effect.timeout(STEP),
        );
        assert.deepStrictEqual(kept, pdf);

        // A site that takes Ctrl+S keeps it: the browser asks nowhere to save. Ctrl+U, which the
        // site leaves, is the browser's, and shows the source once the site has had Ctrl+S.
        const editor = `${site}/editor`;
        yield* Effect.promise(async () => {
          await page
            .getByRole("combobox", { name: "Search or type an address" })
            .first()
            .click({ timeout: STEP });
          await page.keyboard.insertText(editor);
          await page.keyboard.press("Enter");
          await page.getByRole("tab", { name: "Editor" }).first().waitFor({ timeout: STEP });
        });
        yield* textAt(app, editor);
        yield* Effect.promise(() =>
          app.evaluate(({ dialog }) => {
            dialog.showSaveDialog = () => {
              Reflect.set(globalThis, "saveAsked", true);
              return Promise.resolve({ canceled: true, filePath: "" });
            };
          }),
        );
        yield* pressInPage(app, editor, "S");
        yield* pressInPage(app, editor, "U");
        assert.include(yield* sourceOf(app, editor), "<title>Editor</title>");
        assert.include(yield* textAt(app, editor), "Heard: s");
        assert.isFalse(
          yield* Effect.promise(() =>
            app.evaluate(() => Reflect.get(globalThis, "saveAsked") === true),
          ),
        );

        // Ctrl+T is Chrome's alone: a new tab opens though the site would take the key.
        yield* Effect.promise(() =>
          page.getByRole("tab", { name: "Editor" }).first().click({ timeout: STEP }),
        );
        const tabs = yield* Effect.promise(() => page.getByRole("tab").count());
        yield* pressInPage(app, editor, "T");
        yield* Effect.promise(() => page.getByRole("tab").nth(tabs).waitFor({ timeout: STEP }));

        // Chrome's other keys, from the page: Alt+D puts the keys in the address, and Ctrl+PgUp
        // shows the tab before.
        const editorTab = page.getByRole("tab", { name: "Editor" }).first();
        yield* Effect.promise(() => editorTab.click({ timeout: STEP }));
        yield* pressInPage(app, editor, "D", ["alt"]);
        yield* Effect.promise(() =>
          page
            .getByRole("combobox", { name: "Search or type an address" })
            .first()
            .and(page.locator(":focus"))
            .waitFor({ timeout: STEP }),
        );
        yield* Effect.promise(() => editorTab.click({ timeout: STEP }));
        yield* pressInPage(app, editor, "PageUp");
        yield* Effect.promise(() =>
          page
            .getByRole("tab", { name: "Editor", selected: false })
            .first()
            .waitFor({ timeout: STEP }),
        );

        // A key a page leaves acts once: the app's menu, which has Ctrl+R, F11 and Ctrl+W too,
        // does not act on it again.
        const plain = `${site}/plain`;
        yield* Effect.promise(async () => {
          await page
            .getByRole("combobox", { name: "Search or type an address" })
            .first()
            .click({ timeout: STEP });
          await page.keyboard.insertText(plain);
          await page.keyboard.press("Enter");
          await page.getByRole("tab", { name: "Plain" }).first().waitFor({ timeout: STEP });
        });
        yield* textAt(app, plain);
        const loaded = plainLoads;
        yield* pressInPage(app, plain, "R");
        yield* Effect.sync(() => plainLoads).pipe(
          Effect.filterOrFail(
            (loads) => loads > loaded,
            () => "not reloaded",
          ),
          Effect.retry(Schedule.spaced("100 millis")),
          Effect.timeout(STEP),
        );
        yield* Effect.sleep("1 second");
        assert.strictEqual(plainLoads, loaded + 1);

        // The window in full screen hides its tabs on Linux, as Chrome's: counted before.
        const open = yield* Effect.promise(() => page.getByRole("tab").count());
        yield* pressInPage(app, plain, "F11", []);
        yield* browserFullScreen(app).pipe(
          Effect.filterOrFail(
            (windows) => windows.includes(true),
            () => "not full screen",
          ),
          Effect.retry(Schedule.spaced("100 millis")),
          Effect.timeout(STEP),
        );
        yield* Effect.sleep("1 second");
        assert.deepStrictEqual(yield* browserFullScreen(app), [true]);

        // In full screen the page hears Ctrl+W first; left, it closes the tab and no more.
        yield* pressInPage(app, plain, "W");
        yield* Effect.promise(() =>
          app.evaluate(
            ({ webContents }, url) =>
              webContents.getAllWebContents().some((each) => each.getURL() === url),
            plain,
          ),
        ).pipe(
          Effect.filterOrFail(
            (shown) => !shown,
            () => "still open",
          ),
          Effect.retry(Schedule.spaced("100 millis")),
          Effect.timeout(STEP),
        );
        yield* Effect.sleep("1 second");
        assert.deepStrictEqual(yield* browserFullScreen(app), [true]);

        // F11 again, in the window's own page, leaves full screen, the tabs back but that one.
        yield* Effect.promise(() => page.keyboard.press("F11"));
        yield* browserFullScreen(app).pipe(
          Effect.filterOrFail(
            (windows) => !windows.includes(true),
            () => "still full screen",
          ),
          Effect.retry(Schedule.spaced("100 millis")),
          Effect.timeout(STEP),
        );
        yield* Effect.promise(() =>
          page
            .getByRole("tab")
            .nth(open - 2)
            .waitFor({ timeout: STEP }),
        );
        assert.strictEqual(yield* Effect.promise(() => page.getByRole("tab").count()), open - 1);

        // The tab in front showed a page that listens; at a document that cannot, Ctrl+D is
        // the browser's at once, and the star keeps the page.
        const sandboxed = `${site}/sandboxed`;
        yield* Effect.promise(async () => {
          await page
            .getByRole("combobox", { name: "Search or type an address" })
            .first()
            .click({ timeout: STEP });
          await page.keyboard.insertText(sandboxed);
          await page.keyboard.press("Enter");
          await page.getByRole("tab", { name: "Sandboxed" }).first().waitFor({ timeout: STEP });
        });
        yield* pressInPage(app, sandboxed, "D");
        yield* Effect.promise(() => page.getByText("Bookmark added").waitFor({ timeout: STEP }));

        // A page busy past the time the browser waits: the browser reloads at that time, and
        // when the page leaves the key at last, the menu still does not, though another key
        // came between.
        const busy = `${site}/busy`;
        yield* Effect.promise(async () => {
          await page
            .getByRole("combobox", { name: "Search or type an address" })
            .first()
            .click({ timeout: STEP });
          await page.keyboard.insertText(busy);
          await page.keyboard.press("Enter");
          await page.getByRole("tab", { name: "Busy" }).first().waitFor({ timeout: STEP });
        });
        yield* textAt(app, busy);
        const busyLoaded = busyLoads;
        yield* pressInPage(app, busy, "R");
        yield* Effect.sleep("700 millis");
        yield* pressInPage(app, busy, "Control", []);
        yield* Effect.sync(() => busyLoads).pipe(
          Effect.filterOrFail(
            (loads) => loads > busyLoaded,
            () => "not reloaded",
          ),
          Effect.retry(Schedule.spaced("100 millis")),
          Effect.timeout(STEP),
        );
        yield* Effect.sleep("2 seconds");
        assert.strictEqual(busyLoads, busyLoaded + 1);
      }),
    180_000,
  );
});
