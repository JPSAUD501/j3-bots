// SPDX-License-Identifier: AGPL-3.0-or-later
import { CommandId, ServerOrigin } from "@j3-bots/contracts";
import {
  ExtensionManifestJson,
  SwitchableSite,
  UBLOCK_ORIGIN_LITE,
  unpackedExtensionIdOf,
} from "@j3-bots/browser/extensions";
import * as Server from "@j3-bots/server/testing";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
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

// The extensions of the desktop app's browser (decision 0129), as the person
// meets them. uBlock Origin Lite comes on, with its button in the toolbar. A
// page that asks an ad server and a plain host, both on the loopback by the
// browser's host rules, gets only the plain one; the button opens uBO Lite's
// popup under it, which names the page's site, and focus leaving it closes
// it. Turned off on the extensions page, it blocks nothing. An extension
// loaded unpacked, through the folder picker, cannot take a tab where the
// browser's pages may not go, and the popup it asks to open shows as the
// app's own, in no window of the library's; the same folder picked again is
// refused. "Add a translator…", in the page's menu while no translator is
// added, opens the store's page of one. Runs sandboxed where CI installs Chromium's sandbox helper:
// without the sandbox the browser runs no extension. Needs the web client
// built and a display (`xvfb-run`), as the smoke does. No real site is
// touched.

const ADDRESS = "Search or type an address";
const UBOL = "uBlock Origin Lite";

/**
 * The page's two requests, asked anew each time, each answered `loaded` or
 * `blocked`, the ad server's first: one that uBO Lite's default lists block
 * outright (Peter Lowe's). Not doubleclick's: a page's fetch there is
 * answered by uBO Lite's own empty stand-in, by design, and loads.
 */
const askingPage = (port: number) => `<!doctype html><html><head><title>Harbor News</title></head>
<body><h1>Harbor News</h1><script>
  const ask = (url) => fetch(url, { mode: "no-cors", cache: "no-store" }).then(() => "loaded", () => "blocked");
  window.asked = () => Promise.all([
    ask("http://a-ads.com:${port}/banner.js"),
    ask("http://harbor.example:${port}/story.js"),
  ]).then((answers) => answers.join(" "));
</script></body></html>`;

/** Runs `code` in the main world of the page whose address starts with `page`, and answers what it gives. */
const inPage = (app: ElectronApplication, page: string, code: string) =>
  Effect.promise(() =>
    app.evaluate(
      ({ webContents }, { page, code }) => {
        const contents = webContents
          .getAllWebContents()
          .find((each) => each.getURL().startsWith(page));
        if (contents === undefined) return Promise.resolve("");
        const answer: Promise<unknown> = contents.executeJavaScript(code);
        // A page between two documents answers nothing.
        return answer.then(
          (value) => (typeof value === "string" ? value : JSON.stringify(value)),
          () => "",
        );
      },
      { page, code },
    ),
  );

/** The text of the popup `popup`, an extension's page, as the app shows it, or "" while it shows none. */
const popupText = (app: ElectronApplication, popup: string) =>
  Effect.promise(() =>
    app.evaluate(({ BaseWindow, WebContentsView }, popup) => {
      for (const window of BaseWindow.getAllWindows())
        for (const view of window.contentView.children)
          if (
            view instanceof WebContentsView &&
            view.getVisible() &&
            view.webContents.getURL().startsWith(popup)
          )
            return view.webContents.executeJavaScript("document.body.innerText").then(
              (text: unknown) => (typeof text === "string" ? text : ""),
              () => "",
            );
      return Promise.resolve("");
    }, popup),
  );

/** Gives the person's focus to the browser window's page, as a click on it would. */
const focusBrowser = (app: ElectronApplication) =>
  Effect.promise(() =>
    app.evaluate(({ BrowserWindow }) => {
      for (const each of BrowserWindow.getAllWindows()) {
        if (URL.parse(each.webContents.getURL())?.pathname !== "/browser") continue;
        each.focus();
        each.webContents.focus();
      }
    }),
  );

/** The desktop app, paired with the test's server, its browser open on a bot of it. */
const openedBrowser = (command: string, args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const bot = yield* (yield* Server.Bots).create({
      commandId: CommandId.make(command),
      draft: { name: "Harbor Bot", job: "" },
    });
    const origin = yield* Server.origin;
    const server = yield* Schema.decodeEffect(ServerOrigin)(origin.origin);
    const { code } = yield* (yield* Server.Devices).startPairing;
    const fs = yield* FileSystem.FileSystem;
    const profile = yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-extensions-" });
    const app = yield* launch(profile, [linkTo({ _tag: "pair", server, code }), ...args]);
    const main = yield* mainWindow(app);
    yield* pairFromLink(main);
    yield* Effect.promise(() => main.getByText(bot.profile.name).first().click({ timeout: STEP }));
    const window = yield* openBrowser(app, main);
    const screenshot = () =>
      Effect.promise(() =>
        window
          .screenshot({ path: `${import.meta.dirname}/../smoke-failure.png` })
          .catch(() => undefined),
      );
    const until = <A>(read: Effect.Effect<A>, done: (value: A) => boolean) => {
      let last: A | undefined;
      return read.pipe(
        Effect.tap((value) => Effect.sync(() => (last = value))),
        Effect.repeat({ until: done, schedule: Schedule.spaced("200 millis") }),
        Effect.timeout(STEP),
        Effect.tapError(screenshot),
        // What it last read, for the run's log.
        Effect.catch(() => Effect.die(`still ${JSON.stringify(last)}`)),
      );
    };
    const step = (run: (window: Page) => Promise<unknown>) =>
      Effect.promise(() => run(window)).pipe(Effect.tapDefect(screenshot));
    const visit = (address: string, title: string) =>
      step(async (window) => {
        await window.getByRole("combobox", { name: ADDRESS }).first().click({ timeout: STEP });
        await window.keyboard.insertText(address);
        await window.keyboard.press("Enter");
        await window.getByRole("tab", { name: title }).waitFor({ timeout: STEP });
      });
    const manageExtensions = step(async (window) => {
      await window.getByRole("button", { name: "Extensions" }).click({ timeout: STEP });
      await window.getByRole("menuitem", { name: "Manage extensions" }).click({ timeout: STEP });
    });
    // The app's own first page. (Its scheme's: `URL` gives such an address no origin.)
    const { protocol, host } = new URL(main.url());
    const appPage = `${protocol}//${host}/`;
    return { app, appPage, bot: bot.id, until, step, visit, manageExtensions };
  });

/** A small extension of the test's own, as a person would load it unpacked. */
const TEST_TOOLS = {
  "manifest.json": JSON.stringify({
    manifest_version: 3,
    name: "Test Tools",
    version: "1",
    permissions: ["tabs"],
    action: { default_popup: "popup.html" },
    options_page: "page.html",
  }),
  "popup.html": "<!doctype html><title>Test popup</title><p>Test popup here</p>",
  "page.html": "<!doctype html><title>Test Tools page</title><p>Test Tools page</p>",
};

/**
 * An extension whose service worker throws as it starts, and logs an error
 * each time its own page asks it something.
 */
const ERROR_TOOLS = {
  "manifest.json": JSON.stringify({
    manifest_version: 3,
    name: "Error Tools",
    version: "1",
    background: { service_worker: "worker.js" },
    options_page: "page.html",
  }),
  "worker.js": `setTimeout(() => { throw new Error("Error Tools could not start"); }, 0);
chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  console.error("Error Tools was asked " + message);
  reply("logged");
});`,
  "page.html": "<!doctype html><title>Error Tools page</title><p>Error Tools page</p>",
};

/** Writes `files` into a folder of the test's own and answers it, with the extension's id there. */
const extensionFolder = (
  prefix: string,
  files: Readonly<Record<string, string>> & { readonly "manifest.json": string },
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const folder = yield* fs.makeTempDirectoryScoped({ prefix });
    for (const [name, text] of Object.entries(files))
      yield* fs.writeFileString(path.join(folder, name), text);
    const manifest = yield* Schema.decodeEffect(ExtensionManifestJson)(files["manifest.json"]);
    return { folder, id: unpackedExtensionIdOf(folder, manifest, process.platform === "win32") };
  });

/** Has the app's folder picker answer `folder`, as the person picking it would. */
const pickFolder = (app: ElectronApplication, folder: string) =>
  Effect.promise(() =>
    app.evaluate(({ dialog }, folder) => {
      Object.assign(dialog, {
        showOpenDialog: () => Promise.resolve({ canceled: false, filePaths: [folder] }),
      });
    }, folder),
  );

it.layer(Layer.mergeAll(Server.layer(Layer.empty), NodeServices.layer), {
  excludeTestServices: true,
})("desktop app's browser extensions", (it) => {
  it.effect(
    "comes with uBO Lite on, which blocks an ad server, opens its popup from its button, is turned off for a site by a bot, and blocks nothing once turned off",
    () =>
      Effect.gen(function* () {
        let port = 0;
        const site = yield* fakeSite(() => askingPage(port));
        port = Number(new URL(site).port);
        const { app, bot, until, step, visit, manageExtensions } = yield* openedBrowser(
          "extensions-bot",
          [
            // Both hosts the page asks, on the fake site; the browser's DNS never leaves the machine.
            "--host-resolver-rules=MAP a-ads.com 127.0.0.1, MAP harbor.example 127.0.0.1",
          ],
        );
        yield* visit(`${site}/`, "Harbor News");

        // On by default: the ad server's request is blocked, the plain host's loads.
        yield* until(inPage(app, site, "asked()"), (answer) => answer === "blocked loaded");

        // Its button, pinned by default, opens its popup, which names the tab's site. Its
        // text, not its size: under Playwright, Electron sends no `preferred-size-changed`,
        // which sizes a popup, so here it stays as small as it opens.
        yield* step((window) =>
          window.getByRole("button", { name: UBOL }).click({ timeout: STEP }),
        );
        const popupPage = `chrome-extension://${UBLOCK_ORIGIN_LITE.id}/popup.html`;
        const popup = popupText(app, popupPage);
        yield* until(popup, (text) => text.includes("127.0.0.1"));
        // The person sets the site's mode to complete (3) there, as its slider does.
        const COMPLETE = "3";
        const mode = inPage(
          app,
          popupPage,
          `chrome.runtime.sendMessage({ what: "getFilteringMode", hostname: "127.0.0.1" })`,
        );
        const setComplete = inPage(
          app,
          popupPage,
          `chrome.runtime.sendMessage({ what: "setFilteringMode", hostname: "127.0.0.1", level: ${COMPLETE} })`,
        );
        assert.strictEqual(yield* setComplete, COMPLETE);
        // Focus leaving it for the window's page closes it, as a menu closes. (A click by
        // Playwright reaches the page alone and moves no focus between views; a person's does.)
        yield* focusBrowser(app);
        yield* until(popup, (text) => text === "");

        // A bot turns it off for its tab's site, by uBO Lite's own switch, which the app
        // drives from uBO Lite's own page: its tab loads again and gets both, and the bot
        // sees it off there. On again, the ad server is blocked again.
        const { tools } = yield* Server.Browser;
        const desk = `${site}/desk`;
        const { tab } = yield* tools.open(bot, { url: desk }).pipe(Effect.orDie);
        yield* until(inPage(app, desk, "asked()"), (answer) => answer === "blocked loaded");
        const onForSite = tools.extensions(bot, tab).pipe(
          Effect.map(
            ({ extensions }) => extensions.find(({ id }) => id === UBLOCK_ORIGIN_LITE.id)?.site,
          ),
          Effect.orDie,
        );
        assert.strictEqual(yield* onForSite, true);
        const turn = (on: boolean) =>
          tools
            .extensionSite(bot, { tab, extension: UBLOCK_ORIGIN_LITE.id, on })
            .pipe(Effect.orDie);
        assert.deepStrictEqual(yield* turn(false), {
          name: UBOL,
          site: yield* Schema.decodeEffect(SwitchableSite)("127.0.0.1"),
        });
        yield* until(inPage(app, desk, "asked()"), (answer) => answer === "loaded loaded");
        assert.strictEqual(yield* onForSite, false);
        yield* turn(true);
        yield* until(inPage(app, desk, "asked()"), (answer) => answer === "blocked loaded");
        // Back on, the site has the mode the person gave it, not the default.
        yield* step((window) =>
          window.getByRole("button", { name: UBOL }).click({ timeout: STEP }),
        );
        yield* until(popup, (text) => text.includes("127.0.0.1"));
        assert.strictEqual(yield* mode, COMPLETE);
        yield* focusBrowser(app);
        yield* until(popup, (text) => text === "");
        // Closed, its tab leaves the strip, which then has the person's alone.
        yield* tools.close(bot, { tab }).pipe(Effect.orDie);
        yield* until(
          step((window) => window.getByRole("tab", { name: "Harbor News" }).count()),
          (tabs) => tabs === 1,
        );

        // Turned off on the extensions page, it blocks nothing.
        yield* manageExtensions;
        yield* step(async (window) => {
          await window.getByRole("switch", { name: new RegExp(`^${UBOL}`) }).click({
            timeout: STEP,
          });
          await window.getByRole("button", { name: UBOL }).waitFor({
            state: "detached",
            timeout: STEP,
          });
          await window.getByRole("tab", { name: "Harbor News" }).click({ timeout: STEP });
          await window.getByRole("button", { name: "Reload" }).first().click({ timeout: STEP });
        });
        yield* until(inPage(app, site, "asked()"), (answer) => answer === "loaded loaded");
      }),
    240_000,
  );

  it.effect(
    "offers to add a translator from a web page's menu while none is added, by its store page",
    () =>
      Effect.gen(function* () {
        const site = yield* fakeSite(
          "<!doctype html><title>Quiet Story</title><h1>Quiet Story</h1>",
        );
        const { app, until, step, visit } = yield* openedBrowser("translate-bot", [
          // The store's page opens, but nothing reaches the store.
          "--host-resolver-rules=MAP chromewebstore.google.com ~NOTFOUND",
        ]);
        yield* visit(`${site}/`, "Quiet Story");
        // The person's right-click on the page, where nothing is under the pointer.
        yield* Effect.promise(() =>
          app.evaluate(({ webContents }, site) => {
            const contents = webContents
              .getAllWebContents()
              .find((each) => each.getURL().startsWith(site));
            for (const type of ["mouseDown", "mouseUp"] as const)
              contents?.sendInputEvent({ type, x: 320, y: 320, button: "right", clickCount: 1 });
          }, site),
        );
        yield* step((window) =>
          window
            .getByRole("menuitem", { name: "Add a translator…", exact: true })
            .click({ timeout: STEP }),
        );
        const store = "https://chromewebstore.google.com/detail/cofdbpoegempjloogbagkncekinflcnj";
        yield* until(
          Effect.promise(() =>
            app.evaluate(
              ({ webContents }, store) =>
                webContents.getAllWebContents().some((each) => each.getURL() === store),
              store,
            ),
          ),
          (opened) => opened,
        );
      }),
    240_000,
  );

  it.effect(
    "holds an extension loaded unpacked to where pages may go, shows the popup it asks for as its own, and refuses its folder twice",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const folder = yield* fs.makeTempDirectoryScoped({ prefix: "j3-test-tools-" });
        for (const [name, text] of Object.entries(TEST_TOOLS))
          yield* fs.writeFileString(path.join(folder, name), text);
        const manifest = yield* Schema.decodeEffect(ExtensionManifestJson)(
          TEST_TOOLS["manifest.json"],
        );
        const id = unpackedExtensionIdOf(folder, manifest, process.platform === "win32");
        const own = `chrome-extension://${id}/page.html`;
        const site = yield* fakeSite("<!doctype html><title>Calm Page</title><h1>Calm Page</h1>");
        const { app, appPage, until, step, visit, manageExtensions } = yield* openedBrowser(
          "unpacked-bot",
          [],
        );
        yield* visit(`${site}/`, "Calm Page");

        // The folder picker answers the test's folder; what the app tells the person, it keeps.
        yield* Effect.promise(() =>
          app.evaluate(({ dialog }, folder) => {
            const said: Array<string> = [];
            Reflect.set(globalThis, "j3Said", said);
            Object.assign(dialog, {
              showOpenDialog: () => Promise.resolve({ canceled: false, filePaths: [folder] }),
              showMessageBox: (...args: ReadonlyArray<unknown>) => {
                for (const each of args) {
                  const message: unknown =
                    typeof each === "object" && each !== null
                      ? Reflect.get(each, "message")
                      : undefined;
                  if (typeof message === "string") said.push(message);
                }
                return Promise.resolve({ response: 0, checkboxChecked: false });
              },
            });
          }, folder),
        );
        const said = Effect.promise(() =>
          app.evaluate(() => {
            const said: unknown = Reflect.get(globalThis, "j3Said");
            return Array.isArray(said) ? said.join("\n") : "";
          }),
        );
        const loadUnpacked = Effect.andThen(
          manageExtensions,
          step((window) =>
            window.getByRole("button", { name: "Load unpacked" }).click({ timeout: STEP }),
          ),
        );

        yield* loadUnpacked;
        yield* step(async (window) => {
          const tools = window.getByRole("listitem").filter({ hasText: "Test Tools" });
          await tools.getByRole("button", { name: "Options" }).click({ timeout: STEP });
          await window.getByRole("tab", { name: "Test Tools page" }).waitFor({ timeout: STEP });
        });

        // A file of the test's own, which no page may ever read.
        const secret = path.join(folder, "secret.txt");
        const MARKER = "j3-file-never-read";
        yield* fs.writeFileString(secret, MARKER);
        // From here on: every navigation any page starts to a file, each page now and each
        // one made later, and every page the site's tab commits.
        yield* Effect.promise(() =>
          app.evaluate(({ app: electronApp, webContents }, site) => {
            const started: Array<string> = [];
            const committed: Array<string> = [];
            Reflect.set(globalThis, "j3Started", started);
            Reflect.set(globalThis, "j3Committed", committed);
            const watch = (contents: Electron.WebContents) =>
              contents.on("did-start-navigation", (details) => {
                if (details.url.startsWith("file:")) started.push(details.url);
              });
            for (const each of webContents.getAllWebContents()) watch(each);
            electronApp.on("web-contents-created", (_event, contents) => watch(contents));
            webContents
              .getAllWebContents()
              .find((each) => each.getURL().startsWith(site))
              ?.on("did-navigate", (_event, url) => committed.push(url));
          }, site),
        );
        /** Has the extension's own page ask `call` of the site's tab, as `call(id, url)`, and answers how many tabs there are after. */
        const askOfSite = (call: string, to: string) =>
          until(
            inPage(
              app,
              own,
              `chrome.tabs.query({}).then(async (tabs) => {
                const tab = tabs.find((each) => each.url?.startsWith(${JSON.stringify(site)}));
                if (tab === undefined) return "";
                await (${call})(tab.id, ${JSON.stringify(to)});
                return String((await chrome.tabs.query({})).length);
              })`,
            ),
            (answer) => answer !== "",
          );
        const tabsNow = yield* askOfSite("async () => undefined", "");

        // From its own page, it asks the site's tab to the file, to the file's source and to
        // the app's own page, and asks for new tabs on the file and its source: each is
        // refused before anything loads. The tab stays on its page and no tab opens. (What
        // the extension hears is no sign: the library's preload answers `undefined` for a
        // call that failed.)
        for (const to of [`file://${secret}`, `view-source:file://${secret}`, appPage]) {
          const tabs = yield* askOfSite("(id, url) => chrome.tabs.update(id, { url })", to);
          if (tabs !== tabsNow) return yield* Effect.die(`${tabs} tabs, not ${tabsNow}`);
          yield* until(inPage(app, site, "location.href"), (href) => href === `${site}/`);
        }
        for (const to of [`file://${secret}`, `view-source:file://${secret}`]) {
          const tabs = yield* askOfSite("(_id, url) => chrome.tabs.create({ url })", to);
          if (tabs !== tabsNow) return yield* Effect.die(`${tabs} tabs, not ${tabsNow}`);
        }
        // No navigation to the file ever started, so no request for it was made; the tab
        // committed no page on the way; and no page holds a byte of the file.
        const reached = yield* Effect.promise(() =>
          app.evaluate(({ webContents }, marker) => {
            const listed = (key: string) => {
              const list: unknown = Reflect.get(globalThis, key);
              return Array.isArray(list) ? list.map(String) : [];
            };
            return Promise.all(
              webContents.getAllWebContents().map((each) =>
                each.executeJavaScript("document.documentElement.outerHTML").then(
                  (html: unknown) => typeof html === "string" && html.includes(marker),
                  () => false,
                ),
              ),
            ).then((holding) => ({
              started: listed("j3Started"),
              committed: listed("j3Committed"),
              holding: holding.filter(Boolean).length,
            }));
          }, MARKER),
        );
        if (reached.started.length > 0 || reached.committed.length > 0 || reached.holding > 0)
          return yield* Effect.die(`the file was asked for: ${JSON.stringify(reached)}`);

        // The popup it asks for shows as the app's own view, and no window of the library's.
        yield* focusBrowser(app);
        yield* inPage(app, own, "chrome.action.openPopup().then(() => 'asked', String)");
        const popup = popupText(app, `chrome-extension://${id}/popup.html`);
        yield* until(popup, (text) => text.includes("Test popup here"));
        const windows = yield* Effect.promise(() =>
          app.evaluate(
            ({ BrowserWindow }) =>
              BrowserWindow.getAllWindows().filter((each) =>
                each.webContents.getURL().startsWith("chrome-extension://"),
              ).length,
          ),
        );
        if (windows !== 0) return yield* Effect.die(`${windows} of the library's windows`);
        yield* focusBrowser(app);
        yield* until(popup, (text) => text === "");

        // The same folder picked again is refused, plainly.
        yield* loadUnpacked;
        yield* until(said, (text) => text.includes("Test Tools is already here"));
      }),
    240_000,
  );
  it.effect(
    "lists the errors an extension reports, counts one that comes again, and clears them",
    () =>
      Effect.gen(function* () {
        const { folder, id } = yield* extensionFolder("j3-error-tools-", ERROR_TOOLS);
        const site = yield* fakeSite("<!doctype html><title>Calm Page</title><h1>Calm Page</h1>");
        const { app, step, until, visit, manageExtensions } = yield* openedBrowser(
          "errors-bot",
          [],
        );
        yield* visit(`${site}/`, "Calm Page");
        yield* pickFolder(app, folder);
        yield* manageExtensions;
        yield* step((window) =>
          window.getByRole("button", { name: "Load unpacked" }).click({ timeout: STEP }),
        );

        // Its worker threw as it started: the card says so, with the count.
        const card = (window: Page) =>
          window.getByRole("listitem").filter({ hasText: "Error Tools" });
        yield* step((window) =>
          card(window).getByRole("button", { name: "1 error" }).waitFor({ timeout: STEP }),
        );

        // Its own page asks its worker twice: the error it logs is one, counted twice.
        yield* step((window) =>
          card(window).getByRole("button", { name: "Options" }).click({ timeout: STEP }),
        );
        const own = `chrome-extension://${id}/page.html`;
        const ask = until(
          inPage(app, own, "chrome.runtime.sendMessage('again')"),
          (answer) => answer === "logged",
        );
        yield* ask;
        yield* ask;
        yield* step(async (window) => {
          await window.getByRole("tab", { name: "Extensions" }).click({ timeout: STEP });
          await card(window).getByRole("button", { name: "2 errors" }).click({ timeout: STEP });
          await window
            .getByRole("heading", { name: "Errors in Error Tools" })
            .waitFor({ timeout: STEP });
        });
        const rows = (window: Page) => window.getByRole("listitem");
        yield* step(async (window) => {
          const asked = rows(window).filter({ hasText: "Error Tools was asked again" });
          await asked.getByText("2 times").waitFor({ timeout: STEP });
          await asked.getByText("In its service worker").waitFor({ timeout: STEP });
          await rows(window)
            .filter({ hasText: "Uncaught Error: Error Tools could not start" })
            .waitFor({ timeout: STEP });
          // The latest first.
          assert.include(await rows(window).first().innerText(), "Error Tools was asked again");
        });

        // One cleared, then the rest.
        yield* step(async (window) => {
          await rows(window)
            .first()
            .getByRole("button", { name: "Clear this error" })
            .click({ timeout: STEP });
          await rows(window)
            .filter({ hasText: "Error Tools was asked again" })
            .waitFor({ state: "detached", timeout: STEP });
          await window.getByRole("button", { name: "Clear all" }).click({ timeout: STEP });
          await window.getByText("No errors.").waitFor({ timeout: STEP });
          await window.getByRole("button", { name: "Back to extensions" }).click({ timeout: STEP });
          await card(window).getByRole("button", { name: "Options" }).waitFor({ timeout: STEP });
          assert.strictEqual(await card(window).getByRole("button", { name: /error/ }).count(), 0);
        });
      }),
    240_000,
  );
});
