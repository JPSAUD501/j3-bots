// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- the fake site is a plain node:http server, and the app's profile a folder the check writes first.
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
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
  bubbleOf,
  launch,
  linkTo,
  mainWindow,
  openBrowser,
  pairFromLink,
  quickAccessPage,
  quickAccessTo,
  STEP,
} from "./electron.ts";
import { makeDictionary, makePdf } from "./pageFiles.ts";

// Inside a page of the development build's browser, as the person uses it: a
// PDF shows, and find in page finds its text, while a page cannot frame the
// PDF viewer itself; the page's menu offers a link's actions, copies it and
// its text, opens quick access over the page with it in a bot's composer, and
// copies a link to the highlight of a selection; a misspelled word in a
// field has the spell checker's suggestions, from a dictionary the fake site
// serves; the page's full screen, asked by the person, fills the window; and a
// site zoomed to 125% is at 125% after the app starts again.
// Needs the web client built and a display (`xvfb-run`), as the smoke does.
// No real site is touched.

const START = `<!doctype html><html><head><title>Garden</title></head><body>
<p><a id="link" href="/next">The next page</a></p>
<p>Roses are red.</p>
<p><span id="rhyme">Roses are red</span>, my love.</p>
<p><img id="picture" src="/rose.svg" width="80" height="80" alt="A rose"></p>
<textarea id="notes" spellcheck="true" style="font: 32px sans-serif; width: 480px; height: 80px"></textarea>
<p><button id="whole" onclick="document.documentElement.requestFullscreen()">Full screen</button></p>
</body></html>`;
/** Chromium's PDF viewer, which only Chromium itself may put in a frame of a page. */
const PDF_VIEWER = "chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/index.html";
/** A page that frames the viewer itself, and one whose frame goes there on its own. */
const FRAMED = `<!doctype html><html><head><title>Framed</title></head><body>
<iframe id="direct" src="${PDF_VIEWER}"></iframe>
<iframe id="moved" src="/child"></iframe>
</body></html>`;
const CHILD = `<!doctype html><html><body><script>location.href = ${JSON.stringify(PDF_VIEWER)};</script></body></html>`;
const ROSE = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><circle cx="4" cy="4" r="4" fill="crimson"/></svg>`;

/**
 * The fake site: its start page, a PDF, a picture, and the spell checker's
 * dictionary, of a few English words whatever language is asked for. Answers
 * its origin, and the dictionaries Chromium asked it for.
 */
const gardenSite = Effect.sync(() => ({ asked: new Array<string>() })).pipe(
  Effect.flatMap((dictionaries) =>
    Effect.acquireRelease(
      Effect.callback<NodeHttp.Server>((resume) => {
        const pdf = makePdf(["A needle in a haystack."]);
        const dictionary = makeDictionary(["garden", "gardens", "rose", "the", "a"]);
        const server = NodeHttp.createServer((request, response) => {
          const path = new URL(request.url ?? "/", "http://site").pathname;
          if (path === "/doc.pdf")
            return response.writeHead(200, { "content-type": "application/pdf" }).end(pdf);
          if (path === "/framed")
            return response.writeHead(200, { "content-type": "text/html" }).end(FRAMED);
          if (path === "/child")
            return response.writeHead(200, { "content-type": "text/html" }).end(CHILD);
          if (path === "/rose.svg")
            return response.writeHead(200, { "content-type": "image/svg+xml" }).end(ROSE);
          // Chromium asks for `<language>-<version>.bdic`, in lower case.
          if (path.startsWith("/dictionaries/") && path.endsWith(".bdic")) {
            dictionaries.asked.push(path.slice("/dictionaries/".length));
            return response
              .writeHead(200, { "content-type": "application/octet-stream" })
              .end(dictionary);
          }
          return response.writeHead(200, { "content-type": "text/html" }).end(START);
        });
        server.once("error", (cause) => resume(Effect.die(cause)));
        server.listen(0, "127.0.0.1", () => resume(Effect.succeed(server)));
      }),
      (server) =>
        Effect.callback<void>((resume) => {
          server.close(() => resume(Effect.void));
        }),
    ).pipe(
      Effect.flatMap((server) => {
        const address = server.address();
        return address === null || typeof address === "string"
          ? Effect.die("not an IP listener")
          : Effect.succeed({
              origin: `http://127.0.0.1:${address.port}`,
              dictionaries: dictionaries.asked,
            });
      }),
    ),
  ),
);

const Labels = Schema.Array(Schema.String);
const decodeLabels = Schema.decodeUnknownSync(Labels);
const decodeFrames = Schema.decodeUnknownSync(
  Schema.Array(Schema.Struct({ url: Schema.String, document: Schema.String })),
);
const decodeText = Schema.decodeUnknownSync(Schema.String);
const decodeZoom = Schema.decodeUnknownSync(Schema.NullOr(Schema.Finite));

const decodeBox = Schema.decodeUnknownSync(
  Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite, Schema.Finite]),
);
const decodeCount = Schema.decodeUnknownSync(Schema.Int);

/** The menu the browser's window draws over a tab. */
const menuOf = (page: Page) => page.getByRole("menu");
/** That menu while it is open, not on its way out once a row was picked. */
const openMenuOf = (page: Page) => page.locator('[role="menu"][data-open]');

/**
 * Closes the menu open over the tab of `site`, if one is, as the person does
 * with Escape, and waits for the page, a still picture under it, to show
 * again. One on its way out, its row picked, is let go: an Escape past the
 * menu would go to the page.
 */
const closeMenu = (app: ElectronApplication, page: Page, site: string) =>
  Effect.gen(function* () {
    yield* Effect.promise(async () => {
      if (await openMenuOf(page).isVisible()) await page.keyboard.press("Escape");
      await menuOf(page).waitFor({ state: "hidden", timeout: STEP });
    });
    // Shown: its view is in a window on screen, and its page is told it is visible.
    yield* Effect.promise(() =>
      app.evaluate(async ({ BaseWindow, WebContentsView }, site) => {
        for (const window of BaseWindow.getAllWindows()) {
          if (!window.isVisible()) continue;
          for (const view of window.contentView.children) {
            if (!(view instanceof WebContentsView) || !view.getVisible()) continue;
            if (!view.webContents.getURL().startsWith(site)) continue;
            const state: unknown = await view.webContents.executeJavaScript(
              "document.visibilityState",
            );
            return state === "visible";
          }
        }
        return false;
      }, site),
    ).pipe(
      Effect.repeat({ until: (shown) => shown, schedule: Schedule.spaced("100 millis") }),
      Effect.timeout(STEP),
    );
  });

/**
 * The person's right-click at the element `selector` names in the tab of
 * `site`, `at` from its box's corner when given, else at its middle; answers
 * the labels of the menu that opens, a line for a separator, or none.
 */
const rightClick = (
  app: ElectronApplication,
  page: Page,
  site: string,
  selector: string,
  at?: number,
) =>
  Effect.gen(function* () {
    // A menu still open from before closes first, so the one read is this click's.
    yield* closeMenu(app, page, site);
    const [x0, y0, width, height] = yield* Effect.promise(() =>
      app.evaluate(
        ({ webContents }, { site, selector }) =>
          webContents
            .getAllWebContents()
            .find((each) => each.getURL().startsWith(site) && !each.isDestroyed())
            ?.executeJavaScript(
              `(() => { const b = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return [b.x, b.y, b.width, b.height]; })()`,
            ),
        { site, selector },
      ),
    ).pipe(Effect.map(decodeBox));
    const x = Math.round(at === undefined ? x0 + width / 2 : x0 + at);
    const y = Math.round(at === undefined ? y0 + height / 2 : y0 + at);
    yield* Effect.promise(() =>
      app.evaluate(
        ({ webContents }, { site, x, y }) => {
          const contents = webContents
            .getAllWebContents()
            .find((each) => each.getURL().startsWith(site) && !each.isDestroyed());
          for (const type of ["mouseDown", "mouseUp"] as const) {
            contents?.sendInputEvent({ type, x, y, button: "right", clickCount: 1 });
          }
        },
        { site, x, y },
      ),
    );
    const opened = yield* Effect.promise(() =>
      menuOf(page)
        .waitFor({ timeout: 5_000 })
        .then(
          () => true,
          () => false,
        ),
    );
    if (!opened) return [];
    return yield* Effect.promise(() =>
      menuOf(page)
        .locator('[role="menuitem"], [role="separator"]')
        .evaluateAll((rows) =>
          rows.map((row) =>
            row.getAttribute("role") === "separator" ? "—" : (row.textContent ?? "").trim(),
          ),
        ),
    ).pipe(Effect.map(decodeLabels));
  });

const decodeFilling = Schema.decodeUnknownSync(
  Schema.Struct({ full: Schema.Boolean, filled: Schema.Boolean }),
);

/**
 * Whether the window showing the tab of `site` is in full screen, and
 * whether the tab's view takes all of it.
 */
const fillingOf = (app: ElectronApplication, site: string) =>
  Effect.promise(() =>
    app.evaluate(({ BaseWindow, WebContentsView }, site) => {
      for (const window of BaseWindow.getAllWindows()) {
        const view = window.contentView.children.find(
          (child) =>
            child instanceof WebContentsView && child.webContents.getURL().startsWith(site),
        );
        if (view === undefined || !window.isVisible()) continue;
        const shown = view.getBounds();
        const content = window.getContentBounds();
        return {
          full: window.isFullScreen(),
          filled: shown.width === content.width && shown.height === content.height,
        };
      }
      return { full: false, filled: false };
    }, site),
  ).pipe(Effect.map(decodeFilling));

/** The text in the field `#notes` of the tab at `site`. */
const notesOf = (app: ElectronApplication, site: string) =>
  Effect.promise(() =>
    app.evaluate(
      ({ webContents }, site) =>
        webContents
          .getAllWebContents()
          .find((each) => each.getURL().startsWith(site) && !each.isDestroyed())
          ?.executeJavaScript(`document.getElementById("notes").value`),
      site,
    ),
  ).pipe(Effect.map(decodeText));

/** Waits until `#notes` in the tab at `site` holds `text`. */
const notesBecome = (app: ElectronApplication, site: string, text: string) =>
  notesOf(app, site).pipe(
    Effect.repeat({ until: (now) => now === text, schedule: Schedule.spaced("100 millis") }),
    Effect.timeout(STEP),
  );

/** Picks the row labelled `label` of the menu open over the tab. */
const choose = (page: Page, label: string) =>
  Effect.promise(() =>
    menuOf(page).getByRole("menuitem", { name: label, exact: true }).click({ timeout: STEP }),
  );

/** The zoom of the tab at `url`, in percent; none while no tab is there. */
const zoomOf = (app: ElectronApplication, url: string) =>
  Effect.promise(() =>
    app.evaluate(({ webContents }, url) => {
      const contents = webContents
        .getAllWebContents()
        .find((each) => each.getURL() === url && !each.isDestroyed());
      return contents === undefined ? null : Math.round(contents.getZoomFactor() * 100);
    }, url),
  ).pipe(Effect.map(decodeZoom));

/**
 * From `bot`'s conversation in `main`, opens the browser's window and goes to
 * `address` in its bar; answers the window.
 */
const browseTo = (
  app: ElectronApplication,
  main: Page,
  bot: string,
  address: string,
  title: string,
) =>
  Effect.gen(function* () {
    yield* Effect.promise(() => main.getByText(bot).first().click({ timeout: STEP }));
    const page = yield* openBrowser(app, main);
    yield* Effect.promise(async () => {
      await page
        .getByRole("combobox", { name: "Search or type an address" })
        .first()
        .click({ timeout: STEP });
      await page.keyboard.insertText(address);
      await page.keyboard.press("Enter");
      await page.getByRole("tab", { name: title }).first().waitFor({ timeout: STEP });
    });
    return page;
  });

it.layer(Layer.mergeAll(Server.layer(Layer.empty), NodeServices.layer), {
  excludeTestServices: true,
})("inside a page of the desktop app's browser", (it) => {
  it.effect(
    "shows a PDF, offers the page's menu, fills the window, suggests spellings and keeps a site's zoom",
    () =>
      Effect.gen(function* () {
        const origin = yield* Server.origin;
        const bots = yield* Server.Bots;
        // The first bot is the one quick access opens on when nothing says which.
        const first = yield* bots.create({
          commandId: CommandId.make("in-page-first-bot"),
          draft: { name: "Kitchen Bot", job: "" },
        });
        const bot = yield* bots.create({
          commandId: CommandId.make("in-page-bot"),
          draft: { name: "Garden Bot", job: "" },
        });
        // A bot's first turn ends without a word, so the composer does not wait for its hello.
        for (const { id } of [first, bot]) yield* Server.turnFinishes(id);
        const { code } = yield* (yield* Server.Devices).startPairing;
        const fs = yield* FileSystem.FileSystem;
        const profile = yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-in-page-" });
        const server = yield* Schema.decodeEffect(ServerOrigin)(origin.origin);
        const { origin: site, dictionaries } = yield* gardenSite;
        // Spelling starts off, so the spell checker fetches its dictionary only once it is
        // turned on, from the fake site.
        const userData = `${profile}/J3 Bots Development`;
        NodeFS.mkdirSync(userData, { recursive: true });
        NodeFS.writeFileSync(`${userData}/desktop.json`, JSON.stringify({ browserSpelling: [] }));

        yield* Effect.scoped(
          Effect.gen(function* () {
            const app = yield* launch(profile, [linkTo({ _tag: "pair", server, code })]);
            const main = yield* mainWindow(app);
            yield* Effect.promise(() =>
              app.evaluate(({ session }, dictionaries) => {
                session
                  .fromPartition("persist:j3-browser")
                  .setSpellCheckerDictionaryDownloadURL(dictionaries);
              }, `${site}/dictionaries/`),
            );
            yield* pairFromLink(main);
            const page = yield* browseTo(app, main, bot.profile.name, `${site}/`, "Garden");

            // A link's menu: opening and copying it, and asking the bot about it.
            const linkMenu = yield* rightClick(app, page, site, "#link");
            for (const label of [
              "Open link in new tab",
              "Open link in new window",
              "Copy link",
              "Copy link text",
              "Ask Garden Bot about this link",
            ]) {
              assert.include(linkMenu, label);
            }
            const clipboardText = Effect.promise(() =>
              app.evaluate(({ clipboard }) => clipboard.readText()),
            ).pipe(Effect.map(decodeText));
            yield* choose(page, "Copy link");
            assert.strictEqual(yield* clipboardText, `${site}/next`);
            yield* rightClick(app, page, site, "#link");
            yield* choose(page, "Copy link text");
            assert.strictEqual(yield* clipboardText, "The next page");

            // A link to the highlight of a selection found twice on the page: the words right
            // after it set it apart from the first.
            yield* Effect.promise(() =>
              app.evaluate(async ({ webContents }, site) => {
                await webContents
                  .getAllWebContents()
                  .find((each) => each.getURL().startsWith(site))
                  ?.executeJavaScript(
                    `getSelection().selectAllChildren(document.getElementById("rhyme"))`,
                  );
              }, site),
            );
            assert.include(yield* rightClick(app, page, site, "#rhyme"), "Copy link to highlight");
            yield* choose(page, "Copy link to highlight");
            const highlighted = yield* clipboardText.pipe(
              Effect.repeat({
                until: (text) => text.includes(":~:"),
                schedule: Schedule.spaced("100 millis"),
              }),
              Effect.timeout(STEP),
            );
            assert.strictEqual(highlighted, `${site}/#:~:text=Roses%20are%20red,-%2C`);
            // Nothing selected for the menus after it.
            yield* Effect.promise(() =>
              app.evaluate(async ({ webContents }, site) => {
                await webContents
                  .getAllWebContents()
                  .find((each) => each.getURL().startsWith(site))
                  ?.executeJavaScript(`getSelection().removeAllRanges()`);
              }, site),
            );
            yield* rightClick(app, page, site, "#link");
            // Quick access comes over the page, on the bot the menu named, with the link as a
            // chip in its composer, its words and the page's title, and the cursor after it.
            yield* choose(page, "Ask Garden Bot about this link");
            yield* quickAccessTo(app, true);
            const quick = yield* quickAccessPage(app);
            const field = quick.getByRole("combobox", { name: `Message ${bot.profile.name}` });
            const question = "is where the roses are?";
            yield* Effect.promise(async () => {
              await field.getByText("The next page", { exact: true }).waitFor({ timeout: STEP });
              await quick.keyboard.insertText(` ${question}`);
              await quick.keyboard.press("Enter");
              await field.filter({ hasNotText: question }).waitFor({ timeout: STEP });
              await quick.getByText(question).first().waitFor({ timeout: STEP });
              await quick.keyboard.insertText("Half a thought");
              await quick.keyboard.press("Escape");
            });
            // Escape puts it away, and the keys go back to the page itself, not to its window's
            // toolbar.
            yield* quickAccessTo(app, false);
            const pageHasKeys = Effect.promise(() =>
              app.evaluate(
                ({ webContents }, site) =>
                  webContents.getFocusedWebContents()?.getURL().startsWith(site) === true,
                site,
              ),
            ).pipe(
              Effect.repeat({ until: (has) => has, schedule: Schedule.spaced("100 millis") }),
              Effect.timeout(STEP),
            );
            yield* pageHasKeys;
            yield* Server.turnFinishes(bot.id);

            // Asked about again, what was being written stays, and going back to the page's
            // window puts it away. The main window shows another bot meanwhile, so only the ask
            // says which one the menus after it offer.
            yield* rightClick(app, page, site, "#link");
            yield* Effect.promise(async () => {
              await main.getByText(first.profile.name).first().click({ timeout: STEP });
              await main.waitForURL((url) => url.pathname === `/bots/${first.id}`, {
                timeout: STEP,
              });
            });
            yield* choose(page, "Ask Garden Bot about this link");
            yield* quickAccessTo(app, true);
            yield* Effect.promise(() =>
              field
                .filter({ hasText: "Half a thought" })
                .getByText("The next page", { exact: true })
                .waitFor({ timeout: STEP }),
            );
            yield* Effect.promise(async () => {
              const window = await app.browserWindow(page);
              await window.evaluate((browser) => browser.focus());
            });
            yield* quickAccessTo(app, false);
            yield* pageHasKeys;

            // An image's menu, and the page's own where nothing is under the pointer.
            assert.include(yield* rightClick(app, page, site, "#picture"), "Copy image address");
            assert.includeMembers(
              [...(yield* rightClick(app, page, site, "body", 320))],
              ["Back", "Reload", "Save as PDF…", "Ask Garden Bot about this page"],
            );
            // The bot asked last is named as it is now, and once it is gone the menu offers the
            // one the main window shows.
            const menuComesToOffer = (name: string) =>
              rightClick(app, page, site, "body", 320).pipe(
                Effect.repeat({
                  until: (rows) => rows.includes(`Ask ${name} about this page`),
                  schedule: Schedule.spaced("100 millis"),
                }),
                Effect.timeout(STEP),
              );
            yield* bots.update({
              commandId: CommandId.make("in-page-rename"),
              botId: bot.id,
              changes: { profile: { name: "Orchard Bot" } },
            });
            yield* menuComesToOffer("Orchard Bot");
            yield* bots.remove({
              commandId: CommandId.make("in-page-remove"),
              botId: bot.id,
              deleteFiles: false,
            });
            yield* menuComesToOffer(first.profile.name);
            yield* closeMenu(app, page, site);

            // The page's full screen, from the person's click on its button, fills the window;
            // leaving it, the page goes back into the window.
            yield* Effect.promise(() =>
              app.evaluate(async ({ webContents }, site) => {
                const contents = webContents
                  .getAllWebContents()
                  .find((each) => each.getURL().startsWith(site));
                const box: unknown = await contents?.executeJavaScript(
                  `(() => { const b = document.getElementById("whole").getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; })()`,
                );
                if (!Array.isArray(box)) return;
                const [x, y] = box.map(Number);
                if (x === undefined || y === undefined) return;
                contents?.sendInputEvent({ type: "mouseMove", x, y });
                for (const type of ["mouseDown", "mouseUp"] as const) {
                  contents?.sendInputEvent({ type, x, y, button: "left", clickCount: 1 });
                }
              }, site),
            );
            const until = (wanted: boolean) =>
              fillingOf(app, site).pipe(
                Effect.repeat({
                  until: (now) => now.full === wanted && now.filled === wanted,
                  schedule: Schedule.spaced("100 millis"),
                }),
                Effect.timeout(STEP),
              );
            yield* until(true);
            // Its menu comes over the page's still across the window, which stays in full screen.
            assert.include(yield* rightClick(app, page, site, "body", 320), "Reload");
            const across = yield* Effect.promise(() =>
              page.evaluate(() => {
                const still = document.querySelector('[data-slot="filled-still"] img');
                if (still === null) return false;
                const box = still.getBoundingClientRect();
                return box.width === window.innerWidth && box.height === window.innerHeight;
              }),
            ).pipe(
              Effect.repeat({ until: (shown) => shown, schedule: Schedule.spaced("100 millis") }),
              Effect.timeout(STEP),
            );
            assert.isTrue(across);
            assert.isTrue(
              yield* Effect.promise(() =>
                app.evaluate(({ BaseWindow }) =>
                  BaseWindow.getAllWindows().some((window) => window.isFullScreen()),
                ),
              ),
            );
            yield* closeMenu(app, page, site);
            yield* until(true);
            yield* Effect.promise(() =>
              app.evaluate(({ webContents }, site) => {
                void webContents
                  .getAllWebContents()
                  .find((each) => each.getURL().startsWith(site))
                  ?.executeJavaScript("document.exitFullscreen()");
              }, site),
            );
            yield* until(false);

            // Spelling, turned on in Settings, in Portuguese alone: its dictionary is the fake
            // site's (English's may already have come from Chromium's own, for the app's pages),
            // and the field's misspelled word has its suggestions.
            yield* Effect.promise(async () => {
              await main.getByRole("button", { name: "Settings" }).click({ timeout: STEP });
              await main
                .getByRole("navigation", { name: "Settings sections" })
                .getByRole("button", { name: "Browser" })
                .click({ timeout: STEP });
              await main.getByRole("button", { name: "Languages" }).click({ timeout: STEP });
              await main.getByRole("switch", { name: "Check spelling" }).click({ timeout: STEP });
              const language = (name: string) => main.getByRole("checkbox", { name });
              await language("Português (Brasil)").click({ timeout: STEP });
              await main.waitForFunction(
                () =>
                  document.querySelector(
                    '[role="checkbox"][aria-checked="true"][aria-disabled="true"]',
                  ) === null &&
                  document.querySelectorAll('[role="checkbox"][aria-checked="true"]').length === 2,
                undefined,
                { timeout: STEP },
              );
              await language("English").click({ timeout: STEP });
              await main.waitForFunction(
                () =>
                  document.querySelectorAll('[role="checkbox"][aria-checked="true"]').length === 1,
                undefined,
                { timeout: STEP },
              );
              await main.keyboard.press("Escape");
            });
            // Typed again until the dictionary has come: what was typed before is not checked again.
            const typeMisspelled = Effect.promise(() =>
              app.evaluate(async ({ webContents }, site) => {
                const contents = webContents
                  .getAllWebContents()
                  .find((each) => each.getURL().startsWith(site));
                await contents?.executeJavaScript(
                  `(() => { const notes = document.getElementById("notes"); notes.value = ""; notes.focus(); })()`,
                );
                contents?.insertText("gardne ");
              }, site),
            );
            const suggested = yield* typeMisspelled.pipe(
              Effect.andThen(Effect.sleep("300 millis")),
              Effect.andThen(rightClick(app, page, site, "#notes", 24)),
              Effect.repeat({
                until: (labels) => labels.includes("garden"),
                schedule: Schedule.spaced("500 millis"),
              }),
              Effect.timeout(STEP),
            );
            assert.strictEqual(suggested[0], "garden");
            assert.include(suggested, "Add to dictionary");
            assert.isTrue(dictionaries.some((name) => name.startsWith("pt-br")));
            // The suggestion picked takes the misspelled word's place.
            yield* choose(page, "garden");
            yield* notesBecome(app, site, "garden ");

            // Cut and Paste, from the menu, go through the clipboard and back into the field.
            yield* Effect.promise(() =>
              app.evaluate(async ({ webContents }, site) => {
                await webContents
                  .getAllWebContents()
                  .find((each) => each.getURL().startsWith(site))
                  ?.executeJavaScript(
                    `(() => { const notes = document.getElementById("notes"); notes.value = "bake the bread"; notes.focus(); notes.select(); })()`,
                  );
              }, site),
            );
            assert.include(yield* rightClick(app, page, site, "#notes", 24), "Cut");
            yield* choose(page, "Cut");
            yield* notesBecome(app, site, "");
            assert.strictEqual(
              yield* Effect.promise(() =>
                app.evaluate(({ clipboard }) => clipboard.readText()),
              ).pipe(Effect.map(decodeText)),
              "bake the bread",
            );
            assert.include(yield* rightClick(app, page, site, "#notes", 24), "Paste");
            yield* choose(page, "Paste");
            yield* notesBecome(app, site, "bake the bread");

            // Zoomed to 125%, two steps in from the bar's menu.
            yield* Effect.promise(async () => {
              for (const _step of [110, 125]) {
                await page.getByRole("button", { name: "Menu" }).first().click({ timeout: STEP });
                await page.getByRole("button", { name: "Zoom in" }).click({ timeout: STEP });
                await page.keyboard.press("Escape");
              }
            });
            assert.strictEqual(yield* zoomOf(app, `${site}/`), 125);

            const address = page.getByRole("combobox", { name: "Search or type an address" });
            const goTo = (url: string) =>
              Effect.promise(async () => {
                await address.first().click({ timeout: STEP });
                await page.keyboard.press("Control+a");
                await page.keyboard.insertText(url);
                await page.keyboard.press("Enter");
              });
            /**
             * The addresses the frames in the tab at `url` went to, its own first;
             * none while no tab is there. Read from the main process alone, as a
             * wait can read it often: a frame's document is read through a script,
             * which a frame on its way to another document may not answer (assumed;
             * the wait that read it so timed out on CI, and no read was seen hang).
             */
            const frameAddressesAt = (url: string) =>
              Effect.promise(() =>
                app.evaluate(
                  ({ webContents }, url) =>
                    webContents
                      .getAllWebContents()
                      .find((each) => each.getURL() === url && !each.isDestroyed())
                      ?.mainFrame.framesInSubtree.map((frame) => frame.url) ?? [],
                  url,
                ),
              ).pipe(Effect.map(decodeLabels));
            /**
             * The frames in the tab at `url`, its own first, each with the address
             * it went to and the one its document has; none while no tab is there.
             */
            const framesAt = (url: string) =>
              Effect.promise(() =>
                app.evaluate(({ webContents }, url) => {
                  const frames =
                    webContents
                      .getAllWebContents()
                      .find((each) => each.getURL() === url && !each.isDestroyed())?.mainFrame
                      .framesInSubtree ?? [];
                  return Promise.all(
                    frames.map(async (frame) => ({
                      url: frame.url,
                      document: await frame
                        .executeJavaScript("location.href")
                        .catch((cause: unknown) => String(cause)),
                    })),
                  );
                }, url),
              ).pipe(Effect.map(decodeFrames));

            // A page cannot put the PDF viewer in a frame itself, by its address or by a frame
            // going there: the tab's guard lets the viewer's frame in, and Chromium keeps it out.
            yield* goTo(`${site}/framed`);
            // Until both frames have gone to the viewer's address, the one that navigates
            // there itself included.
            let addresses: ReadonlyArray<string> = [];
            yield* frameAddressesAt(`${site}/framed`).pipe(
              Effect.tap((read) =>
                Effect.sync(() => {
                  addresses = read;
                }),
              ),
              Effect.repeat({
                until: (read) =>
                  read.length === 3 && read.slice(1).every((address) => address === PDF_VIEWER),
                schedule: Schedule.spaced("100 millis"),
              }),
              Effect.timeout(STEP),
              Effect.catch(() =>
                Effect.die(`The frames went to ${JSON.stringify(addresses)} after ${STEP} ms`),
              ),
            );
            // Time for the child's own navigation, and for a viewer let in to load.
            yield* Effect.sleep("2 seconds");
            const framed = yield* framesAt(`${site}/framed`).pipe(
              Effect.timeoutOrElse({
                duration: STEP,
                orElse: () => Effect.die(`The frames' documents gave no answer in ${STEP} ms`),
              }),
            );
            // Both frames went to the viewer's address, past the tab's guard, and Chromium
            // gave each its error page instead of the viewer.
            assert.deepStrictEqual(framed, [
              { url: `${site}/framed`, document: `${site}/framed` },
              { url: PDF_VIEWER, document: "chrome-error://chromewebdata/" },
              { url: PDF_VIEWER, document: "chrome-error://chromewebdata/" },
            ]);

            // A PDF shows in Chromium's viewer, and find in page finds its text once it has.
            yield* goTo(`${site}/doc.pdf`);
            yield* Effect.promise(() =>
              app.evaluate(({ webContents }, url) => {
                const frames = webContents.getAllWebContents().find((each) => each.getURL() === url)
                  ?.mainFrame.framesInSubtree;
                // The page, the viewer's frame in it, and the document's in that.
                return frames?.length ?? 0;
              }, `${site}/doc.pdf`),
            ).pipe(
              Effect.map(decodeCount),
              Effect.repeat({
                until: (frames) => frames >= 3,
                schedule: Schedule.spaced("100 millis"),
              }),
              Effect.timeout(STEP),
            );
            yield* Effect.promise(async () => {
              await address.first().click({ timeout: STEP });
              await page.keyboard.press("Control+f");
            });
            const find = yield* bubbleOf(app, "find");
            yield* Effect.promise(() =>
              find.getByRole("textbox", { name: "Find in page" }).fill("needle", { timeout: STEP }),
            );
            // The viewer reads the document as it draws it: until it has, it finds nothing.
            yield* Effect.promise(async () => {
              await find.keyboard.press("Enter");
              return find.getByText("1 of 1").isVisible();
            }).pipe(
              Effect.repeat({ until: (found) => found, schedule: Schedule.spaced("500 millis") }),
              Effect.timeout(STEP),
            );
          }),
        );

        // The app again, on the same profile: the site comes back at 125%.
        yield* Effect.scoped(
          Effect.gen(function* () {
            const app = yield* launch(profile);
            const main = yield* mainWindow(app);
            yield* browseTo(app, main, first.profile.name, `${site}/`, "Garden");
            const zoom = yield* zoomOf(app, `${site}/`).pipe(
              Effect.repeat({
                until: (now) => now === 125,
                schedule: Schedule.spaced("100 millis"),
              }),
              Effect.timeout(STEP),
            );
            assert.strictEqual(zoom, 125);
          }),
        );
      }),
    180_000,
  );
});
