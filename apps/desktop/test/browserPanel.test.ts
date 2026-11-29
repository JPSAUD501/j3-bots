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
import { fakeSite, launch, linkTo, mainWindow, pairFromLink, STEP } from "./electron.ts";

// The development build's own browser, as the person uses it: from a bot's
// conversation the globe opens it beside the conversation, an address typed
// in its bar opens a page of a fake site on the loopback, and the app lays
// the page's view over the place the window's page leaves for it, below the
// find bar while finding, and puts it away while a dialog lies over it. A private tab lives apart from the shared
// sign-ins, and a tab sent to the browser's own window goes there and comes
// back when that window closes. Quitting with that window open ends the
// app. Needs the web client built and a display
// (`xvfb-run`), as the smoke does. No real site is touched.

const SITE_PAGE = `<!doctype html><html><head><title>Fake Shop</title></head>
<body><h1>Fake Shop</h1><p>needle one</p><p>needle two</p><p>needle three</p></body></html>`;

/** Where the views showing `site`'s pages are, by the path of the window holding each: none for the shelf. */
const viewsOf = (app: ElectronApplication, site: string) =>
  app.evaluate(({ BaseWindow, BrowserWindow, WebContentsView, session }, site) => {
    const shared = session.fromPartition("persist:j3-browser");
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
              },
            ]
          : [],
      ),
    );
  }, site);

/** The box of the first combobox named `name` in the page, in its CSS pixels. */
const boxOf = (page: Page, name: string) =>
  page.getByRole("combobox", { name }).first().boundingBox({ timeout: STEP });

it.layer(Layer.mergeAll(Server.layer(Layer.empty), NodeServices.layer), {
  excludeTestServices: true,
})("desktop app's browser", (it) => {
  it.effect(
    "opens beside the conversation, lays the page where the window leaves room, steps aside for a dialog, keeps a private tab apart, and moves a tab to its window",
    () =>
      Effect.gen(function* () {
        const origin = yield* Server.origin;
        const bot = yield* (yield* Server.Bots).create({
          commandId: CommandId.make("browser-bot"),
          draft: { name: "Browser Bot", job: "" },
        });
        const other = yield* (yield* Server.Bots).create({
          commandId: CommandId.make("browser-bot-two"),
          draft: { name: "Second Bot", job: "" },
        });
        const room = yield* (yield* Server.Rooms).create({
          commandId: CommandId.make("browser-room"),
          name: "Fake Room",
          members: [bot.id, other.id],
        });
        const { code } = yield* (yield* Server.Devices).startPairing;
        const fs = yield* FileSystem.FileSystem;
        const profile = yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-browser-" });
        const server = yield* Schema.decodeEffect(ServerOrigin)(origin.origin);
        const site = yield* fakeSite(SITE_PAGE);

        const app = yield* launch(profile, [linkTo({ _tag: "pair", server, code })]);
        const page = yield* mainWindow(app);
        // Wide enough for the browser beside the conversation.
        yield* Effect.promise(() =>
          app.evaluate(({ BrowserWindow }) => {
            for (const window of BrowserWindow.getAllWindows()) {
              if (window.isVisible()) window.setSize(1440, 900);
            }
          }),
        );
        const views = () => Effect.promise(() => viewsOf(app, site));
        const until = <A>(read: Effect.Effect<A>, done: (value: A) => boolean) =>
          read.pipe(
            Effect.repeat({ until: done, schedule: Schedule.spaced("100 millis") }),
            Effect.timeout(STEP),
            // What the window showed, for the CI run's artifacts.
            Effect.tapError(() =>
              Effect.promise(() =>
                page
                  .screenshot({ path: `${import.meta.dirname}/../smoke-failure.png` })
                  .catch(() => undefined),
              ),
            ),
          );

        yield* pairFromLink(page);
        yield* Effect.promise(async () => {
          await page.getByText(bot.profile.name).first().click({ timeout: STEP });
          // The globe opens the browser beside the conversation, on a new tab.
          await page.getByRole("button", { name: "Open browser" }).click({ timeout: STEP });
          const address = page.getByRole("combobox", { name: "Search or type an address" });
          await address.first().click({ timeout: STEP });
          await page.keyboard.insertText(`${site}/`);
          await page.keyboard.press("Enter");
          await page.getByRole("tab", { name: "Fake Shop" }).waitFor({ timeout: STEP });
        });

        // The page's view lies below the toolbar, beside the conversation.
        const [shown] = yield* until(views(), (now) =>
          now.some((view) => view.visible && view.window !== ""),
        );
        assert.isDefined(shown);
        const bar = yield* Effect.promise(() => boxOf(page, "Search or type an address"));
        const conversation = yield* Effect.promise(() =>
          page.getByRole("main").boundingBox({ timeout: STEP }),
        );
        if (shown === undefined || bar === null || conversation === null) {
          return assert.fail("the browser's page or the window's parts were not found");
        }
        assert.isTrue(shown.shared, "a tab opened from the bar is not in the shared sign-ins");
        assert.isAtLeast(shown.bounds.y, Math.floor(bar.y + bar.height));
        assert.isAtLeast(shown.bounds.x, Math.floor(conversation.x + conversation.width) - 1);

        // One of the app's dialogs over it: the page steps aside for a still, and comes back.
        yield* Effect.promise(() =>
          page.getByRole("button", { name: "Settings" }).click({ timeout: STEP }),
        );
        yield* until(views(), (now) => now.every((view) => !view.visible));
        yield* Effect.promise(() => page.keyboard.press("Escape"));
        yield* until(views(), (now) => now.some((view) => view.visible && view.window !== ""));

        // Finding: the bar takes a strip above the page, which moves down for it.
        yield* Effect.promise(async () => {
          await page.getByRole("combobox", { name: "Search or type an address" }).first().click();
          await page.keyboard.press("Control+f");
          await page.getByPlaceholder("Find in page").fill("needle", { timeout: STEP });
          await page.getByText("1 of 3").waitFor({ timeout: STEP });
        });
        yield* until(views(), (now) =>
          now.some((view) => view.visible && view.bounds.y > shown.bounds.y),
        );
        yield* Effect.promise(() => page.keyboard.press("Escape"));

        // A private tab, beside the shared one, in a partition of its own.
        yield* Effect.promise(async () => {
          await page.getByRole("combobox", { name: "Search or type an address" }).first().click();
          await page.keyboard.press("Control+Shift+N");
          // The new tab is in front once the bar says it is private.
          await page.getByText("Private", { exact: true }).waitFor({ timeout: STEP });
          await page.getByRole("combobox", { name: "Search or type an address" }).first().click();
          await page.keyboard.insertText(`${site}/private`);
          await page.keyboard.press("Enter");
        });
        // The private tab in front, the shared one put away in the shelf. The private view shows
        // once its page arrives, which may be after both views are there.
        const both = yield* until(
          views(),
          (now) => now.length === 2 && now.some((view) => !view.shared && view.visible),
        );
        assert.deepStrictEqual(
          both.map((view) => `${view.shared ? "shared" : "private"} ${view.visible}`).toSorted(),
          ["private true", "shared false"],
        );

        // To the browser's own window, and back once it closes.
        yield* Effect.promise(() =>
          page.getByRole("button", { name: "Open in a window" }).click({ timeout: STEP }),
        );
        yield* until(views(), (now) =>
          now.some((view) => view.window === "/browser" && !view.shared),
        );

        // Sent back while the main window is on a room, it shows there, beside the room.
        yield* Effect.promise(async () => {
          await page.getByText(room.name).first().click({ timeout: STEP });
          const popOut = app
            .windows()
            .find((window) => new URL(window.url()).pathname === "/browser");
          if (popOut === undefined) throw new Error("the browser's window has no page");
          await popOut
            .getByRole("button", { name: "Put beside the conversation" })
            .first()
            .click({ timeout: STEP });
        });
        yield* until(views(), (now) =>
          now.some((view) => !view.shared && view.visible && view.window.startsWith("/rooms/")),
        );
        // And to the window again, for its closing to bring it back.
        yield* Effect.promise(() =>
          page.getByRole("button", { name: "Open in a window" }).click({ timeout: STEP }),
        );
        yield* until(views(), (now) =>
          now.some((view) => view.window === "/browser" && !view.shared),
        );
        yield* Effect.promise(() =>
          app.evaluate(({ BrowserWindow }) => {
            for (const window of BrowserWindow.getAllWindows()) {
              if (URL.parse(window.webContents.getURL())?.pathname === "/browser") window.close();
            }
          }),
        );
        yield* until(views(), (now) => now.every((view) => view.window !== "/browser"));
        yield* Effect.promise(() =>
          page.getByRole("tab", { name: "Fake Shop" }).first().waitFor({ timeout: STEP }),
        );

        // Quit with the browser's window open: the app ends.
        yield* Effect.promise(() =>
          page.getByRole("button", { name: "Open in a window" }).click({ timeout: STEP }),
        );
        yield* until(views(), (now) => now.some((view) => view.window === "/browser"));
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
    "opens on a new tab, closes once its last tab leaves for the window or the person or a bot closes it, brings that window forward, shows the downloads button only while it matters, and gives what a shortcut opens from the page the keys",
    () =>
      Effect.gen(function* () {
        const origin = yield* Server.origin;
        const bot = yield* (yield* Server.Bots).create({
          commandId: CommandId.make("browser-places-bot"),
          draft: { name: "Places Bot", job: "" },
        });
        const { code } = yield* (yield* Server.Devices).startPairing;
        const fs = yield* FileSystem.FileSystem;
        const profile = yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-places-" });
        const server = yield* Schema.decodeEffect(ServerOrigin)(origin.origin);
        const site = yield* fakeSite(
          `<!doctype html><html><head><title>Fake Shop</title></head><body><a href="/receipt.txt" download>Receipt</a></body></html>`,
        );
        const app = yield* launch(profile, [linkTo({ _tag: "pair", server, code })]);
        const page = yield* mainWindow(app);
        yield* Effect.promise(() =>
          app.evaluate(({ app, BrowserWindow }, folder) => {
            // The person's downloads stay in the check's own profile.
            app.setPath("downloads", folder);
            for (const window of BrowserWindow.getAllWindows()) {
              if (window.isVisible()) window.setSize(1440, 900);
            }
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
            // What the window showed, for the CI run's artifacts.
            Effect.tapError(() =>
              Effect.promise(() =>
                page
                  .screenshot({ path: `${import.meta.dirname}/../smoke-failure.png` })
                  .catch(() => undefined),
              ),
            ),
          );
        const address = page.getByRole("combobox", { name: "Search or type an address" });
        const downloads = page.getByRole("button", { name: "Downloads" });

        yield* pairFromLink(page);
        yield* Effect.promise(async () => {
          await page.getByText(bot.profile.name).first().click({ timeout: STEP });
          // The globe opens the browser on a new tab, waiting for an address in its bar.
          await page.getByRole("button", { name: "Open browser" }).click({ timeout: STEP });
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

        // A download brings the button; once the list has shown it, the button goes as the list closes.
        yield* Effect.promise(async () => {
          const tab = app.windows().find((window) => window.url().startsWith(site));
          if (tab === undefined) throw new Error("the tab's page was not found");
          await tab.getByRole("link", { name: "Receipt" }).click({ timeout: STEP });
          await downloads.waitFor({ timeout: STEP });
          await downloads.click({ timeout: STEP });
          await page.getByRole("button", { name: "Open", exact: true }).waitFor({ timeout: STEP });
          await page.keyboard.press("Escape");
          // It stays while the pointer and the keys are on it, then goes.
          assert.strictEqual(await downloads.count(), 1);
          await page.mouse.move(8, 8);
          await page.keyboard.press("Control+l");
          await downloads.waitFor({ state: "detached", timeout: STEP });
        });

        // Opened from the page with its shortcut, the downloads list and the star's editor take
        // the keys from the page, so Escape closes them.
        const keysIn = Effect.promise(() =>
          app.evaluate(({ webContents }) => webContents.getFocusedWebContents()?.getURL() ?? ""),
        );
        const inWindow = (url: string) => URL.parse(url)?.origin === new URL(page.url()).origin;
        /** Gives the page the keys, as a click in it does, and presses Ctrl and `key` there. */
        const fromPage = (key: string) =>
          Effect.gen(function* () {
            yield* Effect.promise(() =>
              app.evaluate(({ webContents }, site) => {
                webContents
                  .getAllWebContents()
                  .find((each) => each.getURL().startsWith(site))
                  ?.focus();
              }, site),
            );
            yield* until(keysIn, (url) => url.startsWith(site));
            // As the person's own keys come: through the input the browser's shortcuts are read from.
            yield* Effect.promise(() =>
              app.evaluate(
                ({ webContents }, { site, key }) => {
                  const contents = webContents
                    .getAllWebContents()
                    .find((each) => each.getURL().startsWith(site));
                  for (const type of ["keyDown", "keyUp"] as const) {
                    contents?.sendInputEvent({ type, keyCode: key, modifiers: ["control"] });
                  }
                },
                { site, key },
              ),
            );
          });
        yield* fromPage("J");
        yield* Effect.promise(() =>
          page.getByRole("button", { name: "Open", exact: true }).waitFor({ timeout: STEP }),
        );
        yield* until(keysIn, inWindow);
        yield* Effect.promise(async () => {
          await page.keyboard.press("Escape");
          await page
            .getByRole("button", { name: "Open", exact: true })
            .waitFor({ state: "detached", timeout: STEP });
        });
        yield* fromPage("D");
        yield* Effect.promise(() => page.getByText("Bookmark added").waitFor({ timeout: STEP }));
        yield* until(keysIn, inWindow);
        yield* Effect.promise(async () => {
          await page.keyboard.press("Escape");
          await page.getByText("Bookmark added").waitFor({ state: "detached", timeout: STEP });
        });

        // Its last tab sent to the browser's window, the panel closes, and the globe brings that
        // window forward.
        yield* Effect.promise(() =>
          page.getByRole("button", { name: "Open in a window" }).click({ timeout: STEP }),
        );
        yield* until(browserWindow(), (window) => window?.visible === true);
        yield* Effect.promise(async () => {
          await address.waitFor({ state: "detached", timeout: STEP });
          await page
            .getByRole("button", { name: "Show the browser’s window" })
            .waitFor({ timeout: STEP });
        });
        yield* Effect.promise(() =>
          app.evaluate(({ BrowserWindow }) => {
            for (const window of BrowserWindow.getAllWindows()) {
              if (URL.parse(window.webContents.getURL())?.pathname === "/browser") window.hide();
            }
          }),
        );
        // Hidden, as xvfb has no window manager to minimize it.
        yield* until(browserWindow(), (window) => window?.visible === false);
        yield* Effect.promise(() =>
          page.getByRole("button", { name: "Show the browser’s window" }).click({ timeout: STEP }),
        );
        yield* until(browserWindow(), (window) => window?.visible === true && !window.minimized);

        // Sent back, the tab opens the panel again, and the emptied window closes.
        yield* Effect.promise(async () => {
          const popOut = app
            .windows()
            .find((window) => new URL(window.url()).pathname === "/browser");
          if (popOut === undefined) throw new Error("the browser's window has no page");
          await popOut
            .getByRole("button", { name: "Put beside the conversation" })
            .first()
            .click({ timeout: STEP });
          await page.getByRole("tab", { name: "Fake Shop" }).waitFor({ timeout: STEP });
        });
        yield* until(browserWindow(), (window) => window === null);

        // Closing its last tab closes the panel; opened again, it is on a new tab.
        yield* Effect.promise(async () => {
          await page.getByRole("button", { name: "Close tab" }).first().click({ timeout: STEP });
          await address.waitFor({ state: "detached", timeout: STEP });
          await page.getByRole("button", { name: "Open browser" }).click({ timeout: STEP });
          await page.getByRole("tab", { name: "New tab" }).waitFor({ timeout: STEP });
          await page.keyboard.insertText(`${site}/`);
          await page.keyboard.press("Enter");
          await page.getByRole("tab", { name: "Fake Shop" }).waitFor({ timeout: STEP });
        });
        // A bot closing it closes the panel too. The address the person typed holds the tab for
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
        yield* browser.tools.close(bot.id, { tab: shop.ref });
        yield* Effect.promise(() => address.waitFor({ state: "detached", timeout: STEP }));
      }),
    180_000,
  );
});
