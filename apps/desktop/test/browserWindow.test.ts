// SPDX-License-Identifier: AGPL-3.0-or-later
import { CommandId, ServerOrigin } from "@j3-bots/contracts";
import * as Server from "@j3-bots/server/testing";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as NodeServices from "@effect/platform-node/NodeServices";
import type { ElectronApplication, Page } from "playwright-core";
import {
  bubbleOf,
  clickClosingWindow,
  fakeSite,
  launch,
  linkTo,
  mainWindow,
  openBrowser,
  pairFromLink,
  pressInPage,
  slowFileSite,
  STEP,
} from "./electron.ts";

// The development build's own browser, as the person uses it: the globe in
// the sidebar opens it in its own window, an address typed in its bar opens a
// page of a fake site on the loopback, and the app lays the page's view over
// the place the window's page leaves for it, under the find box, which lies
// over the page while finding, and puts it away while a menu lies over it.
// Private windows open apart from the shared sign-ins, share one partition
// among them, and close with their tabs; the last of them asks first while a
// download of theirs comes in. Closed, a shared window keeps its tabs, and
// the globe brings them back. Quitting with that window open ends the app.
// Needs the web client built and a display (`xvfb-run`), as the smoke does.
// No real site is touched.

const SITE_PAGE = `<!doctype html><html><head><title>Fake Shop</title></head>
<body><h1>Fake Shop</h1><p>needle one</p><p>needle two</p><p>needle three</p></body></html>`;

/**
 * Where the views showing `site`'s pages are, by the path of the window holding each: none for
 * the shelf. `partition` numbers the views' partitions, the same number for the same one.
 */
const viewsOf = (app: ElectronApplication, site: string) =>
  app.evaluate(({ BaseWindow, BrowserWindow, WebContentsView, session }, site) => {
    const shared = session.fromPartition("persist:j3-browser");
    const partitions: Array<typeof shared> = [];
    const partitionOf = (each: typeof shared) => {
      const known = partitions.indexOf(each);
      return known === -1 ? partitions.push(each) - 1 : known;
    };
    // A tab no window shows is in the browser's hidden shelf, a window with no page of its own.
    return BaseWindow.getAllWindows().flatMap((window) =>
      window.contentView.children.flatMap((view) =>
        view instanceof WebContentsView && view.webContents.getURL().startsWith(site)
          ? [
              {
                window:
                  window instanceof BrowserWindow
                    ? (URL.parse(window.webContents.getURL())?.pathname ?? "")
                    : "",
                bounds: view.getBounds(),
                visible: view.getVisible(),
                shared: view.webContents.session === shared,
                partition: partitionOf(view.webContents.session),
              },
            ]
          : [],
      ),
    );
  }, site);

/** Where the bubbles that show over `site`'s page are, in the window's pixels: the views above its page's. */
const bubblesOver = (app: ElectronApplication, site: string) =>
  app.evaluate(
    ({ BrowserWindow, WebContentsView }, site) =>
      BrowserWindow.getAllWindows().flatMap((window) => {
        const views = window.contentView.children;
        const page = views.findIndex(
          (view) => view instanceof WebContentsView && view.webContents.getURL().startsWith(site),
        );
        return views.flatMap((view, index) =>
          page !== -1 &&
          index > page &&
          view instanceof WebContentsView &&
          view.webContents.getURL() === "about:blank" &&
          view.getVisible()
            ? [view.getBounds()]
            : [],
        );
      }),
    site,
  );

/** What the app asked in a system dialog, as `answerQuestions` keeps it. */
const Question = Schema.Struct({
  message: Schema.String,
  detail: Schema.String,
  buttons: Schema.Array(Schema.String),
  defaultId: Schema.Number,
  cancelId: Schema.Number,
});

const ASKED = "__j3Asked";
const ANSWER = "__j3Answer";

/**
 * Answers the app's system dialogs with the button `answer` says, keeping what each asked: under
 * `xvfb-run` there is no person to answer one.
 */
const answerQuestions = (app: ElectronApplication) =>
  Effect.promise(() =>
    app.evaluate(
      ({ dialog }, keys) => {
        const asked: Array<unknown> = [];
        Reflect.set(globalThis, keys.asked, asked);
        Reflect.set(dialog, "showMessageBox", (...args: Array<unknown>) => {
          asked.push(args.at(-1));
          const response: unknown = Reflect.get(globalThis, keys.answer);
          return Promise.resolve({ response, checkboxChecked: false });
        });
      },
      { asked: ASKED, answer: ANSWER },
    ),
  ).pipe(
    Effect.as({
      answer: (button: number) =>
        Effect.promise(() =>
          app.evaluate((_electron, { key, button }) => Reflect.set(globalThis, key, button), {
            key: ANSWER,
            button,
          }),
        ),
      asked: Effect.promise(() =>
        app.evaluate((_electron, key) => Reflect.get(globalThis, key), ASKED),
      ).pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(Question))), Effect.orDie),
    }),
  );

/** The box of the first combobox named `name` in the page, in its CSS pixels. */
const boxOf = (page: Page, name: string) =>
  page.getByRole("combobox", { name }).first().boundingBox({ timeout: STEP });

it.layer(Layer.mergeAll(Server.layer(Layer.empty), NodeServices.layer), {
  excludeTestServices: true,
})("desktop app's browser", (it) => {
  it.effect(
    "opens in its own window, lays the page below its toolbar, steps aside for a menu, keeps private windows apart and closes them together, keeps its tabs once closed, and ends the app on a quit",
    () =>
      Effect.gen(function* () {
        const origin = yield* Server.origin;
        const bot = yield* (yield* Server.Bots).create({
          commandId: CommandId.make("browser-bot"),
          draft: { name: "Browser Bot", job: "" },
        });
        const { code } = yield* (yield* Server.Devices).startPairing;
        const fs = yield* FileSystem.FileSystem;
        const profile = yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-browser-" });
        const server = yield* Schema.decodeEffect(ServerOrigin)(origin.origin);
        const site = yield* fakeSite(SITE_PAGE);

        const app = yield* launch(profile, [linkTo({ _tag: "pair", server, code })]);
        const main = yield* mainWindow(app);
        const views = () => Effect.promise(() => viewsOf(app, site));
        const bubbles = () => Effect.promise(() => bubblesOver(app, site));
        const until = <A>(read: Effect.Effect<A>, done: (value: A) => boolean) =>
          read.pipe(
            Effect.repeat({ until: done, schedule: Schedule.spaced("100 millis") }),
            Effect.timeout(STEP),
            // What the main window showed, for the CI run's artifacts.
            Effect.tapError(() =>
              Effect.promise(() =>
                main
                  .screenshot({ path: `${import.meta.dirname}/../smoke-failure.png` })
                  .catch(() => undefined),
              ),
            ),
          );

        yield* pairFromLink(main);
        yield* Effect.promise(() =>
          main.getByText(bot.profile.name).first().click({ timeout: STEP }),
        );
        // The sidebar's globe opens the browser in its own window, on a new tab.
        const page = yield* openBrowser(app, main);
        yield* Effect.promise(async () => {
          const address = page.getByRole("combobox", { name: "Search or type an address" });
          await address.first().click({ timeout: STEP });
          await page.keyboard.insertText(`${site}/`);
          await page.keyboard.press("Enter");
          await page.getByRole("tab", { name: "Fake Shop" }).waitFor({ timeout: STEP });
        });

        // The page's view lies below the toolbar, in the browser's window.
        const [shown] = yield* until(views(), (now) =>
          now.some((view) => view.visible && view.window === "/browser"),
        );
        assert.isDefined(shown);
        const bar = yield* Effect.promise(() => boxOf(page, "Search or type an address"));
        if (shown === undefined || bar === null) {
          return assert.fail("the browser's page or its bar was not found");
        }
        assert.isTrue(shown.shared, "a tab opened from the bar is not in the shared sign-ins");
        assert.isAtLeast(shown.bounds.y, Math.floor(bar.y + bar.height));

        // The browser's menu over it: the page steps aside for a still, and comes back.
        yield* Effect.promise(() =>
          page.getByRole("button", { name: "Menu" }).click({ timeout: STEP }),
        );
        yield* until(views(), (now) => now.every((view) => !view.visible));
        yield* Effect.promise(() => page.keyboard.press("Escape"));
        yield* until(views(), (now) => now.some((view) => view.visible));

        // Finding: the box lies over the page's top corner, in a view of its own, and the page
        // stays where it is.
        yield* Effect.promise(async () => {
          await page.getByRole("combobox", { name: "Search or type an address" }).first().click();
          await page.keyboard.press("Control+f");
        });
        const find = yield* bubbleOf(app, "find");
        yield* Effect.promise(async () => {
          await find
            .getByRole("textbox", { name: "Find in page" })
            .fill("needle", { timeout: STEP });
          await find.getByText("1 of 3").waitFor({ timeout: STEP });
        });
        const [box] = yield* until(bubbles(), (now) => now.length === 1);
        if (box === undefined) return assert.fail("the find box is not over the page");
        const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
        assert.isAbove(middle.x, shown.bounds.x + shown.bounds.width / 2);
        assert.isBelow(middle.x, shown.bounds.x + shown.bounds.width);
        assert.isAbove(middle.y, shown.bounds.y);
        assert.deepStrictEqual(
          (yield* views()).find((view) => view.visible)?.bounds,
          shown.bounds,
          "the page moved for the find box",
        );
        yield* Effect.promise(() => find.keyboard.press("Escape"));
        yield* until(bubbles(), (now) => now.length === 0);

        // Ctrl+Shift+N: a private window of its own, beside the shared one, in a partition apart.
        /** Opens a private window from `from` with its keys, and a page of the site in it. */
        const openPrivate = (from: Page, path: string) =>
          Effect.promise(async () => {
            const opened = app.waitForEvent("window", {
              predicate: (each) => URL.parse(each.url())?.pathname === "/browser",
              timeout: STEP,
            });
            await from.getByRole("combobox", { name: "Search or type an address" }).first().click();
            await from.keyboard.press("Control+Shift+N");
            const window = await opened;
            await window.getByText("You’re browsing privately").waitFor({ timeout: STEP });
            await window
              .getByRole("combobox", { name: "Search or type an address" })
              .first()
              .click();
            await window.keyboard.insertText(`${site}/${path}`);
            await window.keyboard.press("Enter");
            return window;
          });
        const first = yield* openPrivate(page, "private");
        const apart = yield* until(
          views(),
          (now) => now.length === 2 && now.some((view) => !view.shared && view.visible),
        );
        assert.deepStrictEqual(
          apart.map((view) => `${view.shared ? "shared" : "private"} ${view.visible}`).toSorted(),
          ["private true", "shared true"],
        );
        // A second private window shares the first's partition, as Chrome's Incognito windows do.
        yield* openPrivate(first, "private-too");
        const privately = yield* until(
          views(),
          (now) => now.filter((view) => !view.shared && view.visible).length === 2,
        );
        assert.strictEqual(
          new Set(privately.filter((view) => !view.shared).map((view) => view.partition)).size,
          1,
        );
        // Their mark closes them both, with their tabs: none goes to the shelf.
        yield* Effect.promise(() =>
          first.getByRole("button", { name: "Private window, 2 open" }).click({ timeout: STEP }),
        );
        yield* clickClosingWindow(
          app,
          first.getByRole("menuitem", { name: "Close all 2 private windows" }),
        );
        yield* until(views(), (now) => now.length === 1 && now.every((view) => view.shared));

        // Closed, the shared window keeps its tab on the shelf, and the globe opens it on it again.
        yield* Effect.promise(async () =>
          (await app.browserWindow(page)).evaluate((window) => window.close()),
        );
        yield* until(
          views(),
          (now) => now.length === 1 && now.every((view) => view.window !== "/browser"),
        );
        const again = yield* openBrowser(app, main);
        yield* Effect.promise(() =>
          again.getByRole("tab", { name: "Fake Shop" }).first().waitFor({ timeout: STEP }),
        );
        yield* until(views(), (now) =>
          now.some((view) => view.window === "/browser" && view.shared && view.visible),
        );

        // Quit with the browser's window open: the app ends.
        const child = app.process();
        const exited = Effect.callback<void>((resume) => {
          const ended = () => resume(Effect.void);
          if (child.exitCode !== null || child.signalCode !== null) ended();
          else child.once("exit", ended);
          return Effect.sync(() => child.off("exit", ended));
        });
        // Asked once the evaluation has answered, so its answer is not cut off by the quit.
        yield* Effect.promise(() =>
          app.evaluate(({ app }) => {
            setImmediate(() => app.quit());
          }),
        );
        yield* exited.pipe(
          Effect.timeout(STEP),
          Effect.mapError(
            () => "the app did not end after quitting with its browser's window open",
          ),
        );
      }),
    180_000,
  );

  it.effect(
    "opens on a new tab, closes once its last tab closes by the person or a bot, comes forward from the globe, shows the downloads button only while it matters, opens the downloads bubble as a download begins and the downloads page from its shortcut, keeps a private window's downloads and open tabs to the private windows, forgetting its downloads with the last, and gives what a shortcut opens from the page the keys",
    () =>
      Effect.gen(function* () {
        const origin = yield* Server.origin;
        const bot = yield* (yield* Server.Bots).create({
          commandId: CommandId.make("browser-window-bot"),
          draft: { name: "Window Bot", job: "" },
        });
        const { code } = yield* (yield* Server.Devices).startPairing;
        const fs = yield* FileSystem.FileSystem;
        const profile = yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-window-" });
        const server = yield* Schema.decodeEffect(ServerOrigin)(origin.origin);
        const site = yield* fakeSite(
          `<!doctype html><html><head><title>Fake Shop</title></head><body><a href="/receipt.txt" download>Receipt</a></body></html>`,
        );
        const app = yield* launch(profile, [linkTo({ _tag: "pair", server, code })]);
        const main = yield* mainWindow(app);
        yield* Effect.promise(() =>
          app.evaluate(({ app }, folder) => {
            // The person's downloads stay in the check's own profile.
            app.setPath("downloads", folder);
          }, `${profile}/downloads`),
        );
        /** The browser's own window, as the main process has it: open, shown, minimized. */
        const browserWindow = () =>
          Effect.promise(() =>
            app.evaluate(({ BrowserWindow }) => {
              const window = BrowserWindow.getAllWindows().find(
                (each) => URL.parse(each.webContents.getURL())?.pathname === "/browser",
              );
              return window === undefined
                ? null
                : { visible: window.isVisible(), minimized: window.isMinimized() };
            }),
          );
        const until = <A>(read: Effect.Effect<A>, done: (value: A) => boolean) =>
          read.pipe(
            Effect.repeat({ until: done, schedule: Schedule.spaced("100 millis") }),
            Effect.timeout(STEP),
            // What the main window showed, for the CI run's artifacts.
            Effect.tapError(() =>
              Effect.promise(() =>
                main
                  .screenshot({ path: `${import.meta.dirname}/../smoke-failure.png` })
                  .catch(() => undefined),
              ),
            ),
          );

        yield* pairFromLink(main);
        yield* Effect.promise(() =>
          main.getByText(bot.profile.name).first().click({ timeout: STEP }),
        );
        // The globe opens the browser on a new tab, waiting for an address in its bar.
        const page = yield* openBrowser(app, main);
        const downloads = page.getByRole("button", { name: "Downloads" });
        yield* Effect.promise(async () => {
          await page.getByRole("tab", { name: "New tab" }).waitFor({ timeout: STEP });
          await page.waitForFunction(
            () => document.activeElement?.getAttribute("role") === "combobox",
            null,
            { timeout: STEP },
          );
          // Nothing was downloaded: the bar has no downloads button.
          assert.strictEqual(await downloads.count(), 0);
          await page.keyboard.insertText(`${site}/`);
          await page.keyboard.press("Enter");
          // The new tab went there: it is the only one.
          await page.getByRole("tab", { name: "Fake Shop" }).waitFor({ timeout: STEP });
          assert.strictEqual(await page.getByRole("tab").count(), 1);
        });

        // A download brings the button and opens its bubble by itself, which closes on its own
        // a few seconds later; the download seen, the button goes with it. The two are watched
        // from before the click, which may return only once the download began.
        const recent = page.getByText("Recent downloads");
        yield* Effect.promise(async () => {
          const tab = app.windows().find((window) => window.url().startsWith(site));
          if (tab === undefined) throw new Error("the tab's page was not found");
          await page.mouse.move(8, 8);
          const together = page.waitForFunction(
            () => {
              const button = document.querySelector('button[aria-label="Downloads"]');
              const bubble = [...document.querySelectorAll('[role="dialog"]')].some((each) =>
                each.textContent.includes("Recent downloads"),
              );
              return bubble && button !== null && button.closest("[inert]") === null;
            },
            null,
            { timeout: STEP },
          );
          await tab.getByRole("link", { name: "Receipt" }).click({ timeout: STEP });
          await together;
          await recent.waitFor({ state: "detached", timeout: STEP });
          await downloads.waitFor({ state: "detached", timeout: STEP });
        });

        // Its shortcut, pressed in the page, opens the downloads page in a tab of its own, which
        // lists the download.
        yield* pressInPage(app, site, "J");
        yield* Effect.promise(async () => {
          await page
            .getByRole("tab", { name: "Downloads", exact: true })
            .waitFor({ timeout: STEP });
          await page
            .getByRole("button", { name: "receipt.txt", exact: true })
            .waitFor({ timeout: STEP });
        });
        yield* Effect.promise(async () => {
          await page.getByRole("button", { name: "Close tab" }).last().click({ timeout: STEP });
          await page.getByRole("tab", { name: "Downloads", exact: true }).waitFor({
            state: "detached",
            timeout: STEP,
          });
        });

        // A private window's downloads and tabs are its own, as in Chrome: its bubble and
        // downloads page list its downloads alone and its bar offers its tabs alone, the shared
        // window hears nothing of them, and its downloads are forgotten with the last private
        // window, their files kept. Its tab is at another name of the site, so a shortcut pressed
        // in a page finds the one meant.
        const privateSite = site.replace("127.0.0.1", "localhost");
        /**
         * The sites of the open tabs `window`'s bar offers to go to for what is typed: each kind
         * of window offers its own, as Chrome offers a profile's own.
         */
        const tabsOffered = (window: Page) =>
          Effect.promise(async () => {
            await window
              .getByRole("combobox", { name: "Search or type an address" })
              .first()
              .click({ timeout: STEP });
            await window.keyboard.insertText("Fake");
            const rows = window.getByRole("option").filter({ hasText: "Go to the open tab" });
            await rows.first().waitFor({ timeout: STEP });
            const offered = await rows.allInnerTexts();
            await window.keyboard.press("Escape");
            return offered.map((text) => (text.includes("localhost") ? "private" : "shared"));
          });
        const openPrivate = Effect.promise(async () => {
          const opened = app.waitForEvent("window", {
            predicate: (each) => URL.parse(each.url())?.pathname === "/browser" && each !== page,
            timeout: STEP,
          });
          await page.getByRole("combobox", { name: "Search or type an address" }).first().click();
          await page.keyboard.press("Control+Shift+N");
          const window = await opened;
          await window.getByText("You’re browsing privately").waitFor({ timeout: STEP });
          await window.getByRole("combobox", { name: "Search or type an address" }).first().click();
          await window.keyboard.insertText(`${privateSite}/`);
          await window.keyboard.press("Enter");
          await window.getByRole("tab", { name: "Fake Shop" }).waitFor({ timeout: STEP });
          return window;
        });
        const privately = yield* openPrivate;
        yield* Effect.promise(async () => {
          const tab = app.windows().find((window) => window.url().startsWith(privateSite));
          if (tab === undefined) throw new Error("the private tab's page was not found");
          await tab.getByRole("link", { name: "Receipt" }).click({ timeout: STEP });
          await privately.getByText("Recent downloads").waitFor({ timeout: STEP });
          await privately.getByText("receipt (2).txt").waitFor({ timeout: STEP });
          assert.strictEqual(await privately.getByText("receipt.txt", { exact: true }).count(), 0);
          // Unseen in the private window alone: the shared window's bar has no downloads button.
          assert.strictEqual(await downloads.count(), 0);
        });
        yield* pressInPage(app, privateSite, "J");
        yield* Effect.promise(async () => {
          await privately
            .getByRole("button", { name: "receipt (2).txt", exact: true })
            .waitFor({ timeout: STEP });
          assert.strictEqual(
            await privately.getByRole("button", { name: "receipt.txt", exact: true }).count(),
            0,
          );
        });
        assert.deepStrictEqual(yield* tabsOffered(privately), ["private"]);
        yield* pressInPage(app, site, "J");
        yield* Effect.promise(async () => {
          await page
            .getByRole("button", { name: "receipt.txt", exact: true })
            .waitFor({ timeout: STEP });
          assert.strictEqual(
            await page.getByRole("button", { name: "receipt (2).txt", exact: true }).count(),
            0,
          );
        });
        assert.deepStrictEqual(yield* tabsOffered(page), ["shared"]);
        yield* Effect.promise(async () => {
          await page.getByRole("button", { name: "Close tab" }).last().click({ timeout: STEP });
          await page.getByRole("tab", { name: "Downloads", exact: true }).waitFor({
            state: "detached",
            timeout: STEP,
          });
        });
        // The last private window closed, a new one lists none of its downloads; the file stays.
        yield* Effect.promise(async () =>
          (await app.browserWindow(privately)).evaluate((window) => window.close()),
        );
        const again = yield* openPrivate;
        yield* pressInPage(app, privateSite, "J");
        yield* Effect.promise(async () => {
          await again.getByText("Nothing downloaded yet").waitFor({ timeout: STEP });
          await (await app.browserWindow(again)).evaluate((window) => window.close());
        });
        assert.isTrue(yield* fs.exists(`${profile}/downloads/receipt (2).txt`));

        // Opened from the page with its shortcut, the star's editor takes the keys from the
        // page, so Escape closes it.
        const keysIn = Effect.promise(() =>
          app.evaluate(({ webContents }) => webContents.getFocusedWebContents()?.getURL() ?? ""),
        );
        const inWindow = (url: string) => URL.parse(url)?.pathname === "/browser";
        yield* pressInPage(app, site, "D");
        yield* Effect.promise(() => page.getByText("Bookmark added").waitFor({ timeout: STEP }));
        yield* until(keysIn, inWindow);
        yield* Effect.promise(async () => {
          await page.keyboard.press("Escape");
          await page.getByText("Bookmark added").waitFor({ state: "detached", timeout: STEP });
        });

        // Hidden, as xvfb has no window manager to minimize it, the globe brings it forward.
        yield* Effect.promise(async () =>
          (await app.browserWindow(page)).evaluate((window) => window.hide()),
        );
        yield* until(browserWindow(), (window) => window?.visible === false);
        yield* openBrowser(app, main);
        yield* until(browserWindow(), (window) => window?.visible === true && !window.minimized);

        // Closing its last tab closes the window; opened again, it is on a new tab.
        yield* Effect.promise(() =>
          page.getByRole("button", { name: "Close tab" }).first().click({ timeout: STEP }),
        );
        yield* until(browserWindow(), (window) => window === null);
        const fresh = yield* openBrowser(app, main);
        yield* Effect.promise(async () => {
          await fresh.getByRole("tab", { name: "New tab" }).waitFor({ timeout: STEP });
          await fresh.waitForFunction(
            () => document.activeElement?.getAttribute("role") === "combobox",
            null,
            { timeout: STEP },
          );
          await fresh.keyboard.insertText(`${site}/`);
          await fresh.keyboard.press("Enter");
          await fresh.getByRole("tab", { name: "Fake Shop" }).waitFor({ timeout: STEP });
        });
        // A bot closing it closes the window too. The address the person typed holds the tab for
        // them until the server publishes that their hold ended, 10 s on (`BROWSER_PERSON_HOLD_MS`).
        const browser = yield* Server.Browser;
        const shop = yield* browser.all.pipe(
          Stream.map(({ tabs }) =>
            tabs.find((tab) => tab.url.startsWith(site) && tab.heldBy === null),
          ),
          Stream.filter((tab) => tab !== undefined),
          Stream.runHead,
          Effect.flatMap(Effect.fromOption),
          Effect.timeout(STEP),
        );
        yield* browser.tools.close(Server.by(bot.id), { tab: shop.ref });
        yield* until(browserWindow(), (window) => window === null);
      }),
    180_000,
  );

  it.effect(
    "asks before the last private window closes with a download coming in: Continue downloading keeps the window and the download and shows the downloads page, Cancel download cancels it and closes",
    () =>
      Effect.gen(function* () {
        const bot = yield* (yield* Server.Bots).create({
          commandId: CommandId.make("private-download-bot"),
          draft: { name: "Private Bot", job: "" },
        });
        const { code } = yield* (yield* Server.Devices).startPairing;
        const fs = yield* FileSystem.FileSystem;
        const profile = yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-private-" });
        const server = yield* Schema.decodeEffect(ServerOrigin)((yield* Server.origin).origin);
        const site = yield* slowFileSite;
        const app = yield* launch(profile, [linkTo({ _tag: "pair", server, code })]);
        const main = yield* mainWindow(app);
        yield* Effect.promise(() =>
          app.evaluate(({ app }, folder) => {
            // The person's downloads stay in the check's own profile.
            app.setPath("downloads", folder);
          }, `${profile}/downloads`),
        );
        const questions = yield* answerQuestions(app);
        const until = <A>(read: Effect.Effect<A>, done: (value: A) => boolean) =>
          read.pipe(
            Effect.repeat({ until: done, schedule: Schedule.spaced("100 millis") }),
            Effect.timeout(STEP),
          );
        yield* pairFromLink(main);
        yield* Effect.promise(() =>
          main.getByText(bot.profile.name).first().click({ timeout: STEP }),
        );
        const page = yield* openBrowser(app, main);

        // A private window's tab downloads a file that keeps coming.
        const privately = yield* Effect.promise(async () => {
          const opened = app.waitForEvent("window", {
            predicate: (each) => URL.parse(each.url())?.pathname === "/browser" && each !== page,
            timeout: STEP,
          });
          await page.getByRole("combobox", { name: "Search or type an address" }).first().click();
          await page.keyboard.press("Control+Shift+N");
          const window = await opened;
          await window.getByText("You’re browsing privately").waitFor({ timeout: STEP });
          await window.getByRole("combobox", { name: "Search or type an address" }).first().click();
          await window.keyboard.insertText(`${site.origin}/`);
          await window.keyboard.press("Enter");
          await window.getByRole("tab", { name: "Fake Shop" }).waitFor({ timeout: STEP });
          const tab = app.windows().find((each) => each.url().startsWith(site.origin));
          if (tab === undefined) throw new Error("the private tab's page was not found");
          await window.mouse.move(8, 8);
          await tab.getByRole("link", { name: "Big file" }).click({ timeout: STEP });
          await window.getByText("Recent downloads").waitFor({ timeout: STEP });
          await window.getByText("Recent downloads").waitFor({ state: "detached", timeout: STEP });
          return window;
        });

        // Closing its last tab asks first; Continue downloading, the default, keeps the window,
        // its tab and the download, and shows the downloads page there.
        yield* questions.answer(1);
        yield* Effect.promise(() =>
          privately.getByRole("button", { name: "Close tab" }).click({ timeout: STEP }),
        );
        yield* until(questions.asked, (asked) => asked.length === 1);
        assert.deepStrictEqual(yield* questions.asked, [
          {
            message: "Download in progress",
            detail: "Close all private windows anyway? The download will be cancelled.",
            buttons: ["Cancel download", "Continue downloading"],
            defaultId: 1,
            cancelId: 1,
          },
        ]);
        yield* Effect.promise(async () => {
          await privately
            .getByRole("tab", { name: "Downloads", exact: true })
            .waitFor({ timeout: STEP });
          await privately.getByRole("tab", { name: "Fake Shop" }).waitFor({ timeout: STEP });
          await privately.getByText("big.txt", { exact: true }).waitFor({ timeout: STEP });
        });
        assert.isFalse(site.dropped());

        // Closing the window asks again; Cancel download cancels it, and the window closes.
        yield* questions.answer(0);
        yield* Effect.promise(async () =>
          (await app.browserWindow(privately)).evaluate((window) => window.close()),
        );
        yield* until(questions.asked, (asked) => asked.length === 2);
        yield* until(
          Effect.sync(() => privately.isClosed()),
          (closed) => closed,
        );
        yield* until(Effect.sync(site.dropped), (dropped) => dropped);
      }),
    180_000,
  );
});
