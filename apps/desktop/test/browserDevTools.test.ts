// SPDX-License-Identifier: AGPL-3.0-or-later
import { CommandId, ServerOrigin, type SharedBrowserTab } from "@j3-bots/contracts";
import * as Server from "@j3-bots/server/testing";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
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

// The page's developer tools, in the desktop app's browser: F12, Ctrl+Shift+I
// and the page menu's Inspect open them, docked beside the page at first and
// moved by the menu's Dock side, and a bot driving the tab goes on while they
// are open, its driver beside them on the page's debugger. Needs
// the web client built and a display (`xvfb-run`), as the smoke does. No real
// site is touched.

const FORM_PAGE = `<!doctype html><html><head><title>Fake Form</title></head>
<body><input id="field" aria-label="Field"><button id="press"
onclick="document.title = 'Pressed'">Press</button></body></html>`;

const decodeOpen = Schema.decodeUnknownSync(Schema.Boolean);
const decodeCount = Schema.decodeUnknownSync(Schema.Int);

/**
 * Whether the developer tools of the tab at `url` are open: the browser
 * gives each its own front end, which the tab keeps while they are.
 */
const toolsOpen = (app: ElectronApplication, url: string) =>
  Effect.promise(() =>
    app.evaluate(({ webContents }, url) => {
      const tools = webContents
        .getAllWebContents()
        .find((each) => each.getURL() === url && !each.isDestroyed())?.devToolsWebContents;
      return tools !== undefined && tools !== null && !tools.isDestroyed();
    }, url),
  ).pipe(Effect.map(decodeOpen));

/** How many windows the app has open. */
const windowCount = (app: ElectronApplication) =>
  Effect.promise(() =>
    app.evaluate(
      ({ BaseWindow }) => BaseWindow.getAllWindows().filter((each) => !each.isDestroyed()).length,
    ),
  ).pipe(Effect.map(decodeCount), Effect.timeout(STEP));

/** Waits until the app has `count` windows open. */
const windowsBecome = (app: ElectronApplication, count: number) =>
  windowCount(app).pipe(
    Effect.repeat({ until: (now) => now === count, schedule: Schedule.spaced("100 millis") }),
    Effect.timeout(STEP),
  );

/** Waits until the tools of the tab at `url` are open, or closed. */
const toolsBecome = (app: ElectronApplication, url: string, open: boolean) =>
  toolsOpen(app, url).pipe(
    Effect.repeat({ until: (now) => now === open, schedule: Schedule.spaced("100 millis") }),
    Effect.timeout(STEP),
  );

/** The person presses a key in the page of the tab at `url`, as its view takes keys. */
const pressInPage = (
  app: ElectronApplication,
  url: string,
  keyCode: string,
  modifiers: ReadonlyArray<"control" | "shift">,
) =>
  Effect.promise(() =>
    app.evaluate(
      ({ webContents }, { url, keyCode, modifiers }) => {
        const contents = webContents
          .getAllWebContents()
          .find((each) => each.getURL() === url && !each.isDestroyed());
        if (contents === undefined) throw new Error(`no view shows ${url}`);
        contents.focus();
        contents.sendInputEvent({ type: "keyDown", keyCode, modifiers: [...modifiers] });
        contents.sendInputEvent({ type: "keyUp", keyCode, modifiers: [...modifiers] });
      },
      { url, keyCode, modifiers },
    ),
  ).pipe(Effect.timeout(STEP));

/** The person right-clicks the page of the tab at `url`, near its corner. */
const rightClick = (app: ElectronApplication, url: string) =>
  Effect.promise(() =>
    app.evaluate(({ webContents }, url) => {
      const contents = webContents
        .getAllWebContents()
        .find((each) => each.getURL() === url && !each.isDestroyed());
      for (const type of ["mouseDown", "mouseUp"] as const) {
        contents?.sendInputEvent({ type, x: 200, y: 200, button: "right", clickCount: 1 });
      }
    }, url),
  ).pipe(Effect.timeout(STEP));

it.layer(Layer.mergeAll(Server.layer(Layer.empty), NodeServices.layer), {
  excludeTestServices: true,
})("the developer tools in the desktop app's browser", (it) => {
  it.effect(
    "open with F12, close with Ctrl+Shift+I, open on Inspect, and leave a bot's driving going on",
    () =>
      Effect.gen(function* () {
        const origin = yield* Server.origin;
        const bot = yield* (yield* Server.Bots).create({
          commandId: CommandId.make("tools-bot"),
          draft: { name: "Tools Bot", job: "" },
        });
        const { code } = yield* (yield* Server.Devices).startPairing;
        const fs = yield* FileSystem.FileSystem;
        const profile = yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-tools-" });
        const server = yield* Schema.decodeEffect(ServerOrigin)(origin.origin);
        const site = yield* fakeSite(FORM_PAGE);
        const browser = yield* Server.Browser;
        /** The tab at `url` as the server lists it, once `done` takes it. */
        const listed = (url: string, done: (tab: SharedBrowserTab) => boolean) =>
          browser.all.pipe(
            Stream.map(({ tabs }) => tabs.find((tab) => tab.url === url && done(tab))),
            Stream.filter((tab) => tab !== undefined),
            Stream.runHead,
            Effect.flatMap(Effect.fromOption),
            Effect.timeout(STEP),
          );

        const app = yield* launch(profile, [linkTo({ _tag: "pair", server, code })]);
        const main = yield* mainWindow(app);
        yield* pairFromLink(main);
        yield* Effect.promise(() =>
          main.getByText(bot.profile.name).first().click({ timeout: STEP }),
        );
        const page = yield* openBrowser(app, main);
        const url = `${site}/`;
        yield* Effect.promise(async () => {
          await page
            .getByRole("combobox", { name: "Search or type an address" })
            .first()
            .click({ timeout: STEP });
          await page.keyboard.insertText(url);
          await page.keyboard.press("Enter");
        });
        // The person's address holds the tab for them until 10 s on (`BROWSER_PERSON_HOLD_MS`).
        const form = yield* listed(
          url,
          (tab) => tab.where.kind === "desktop" && tab.heldBy === null,
        );

        // F12 in the page opens the tools: a browser shortcut, not the person using the page.
        // They open docked, in the browser's window: no window of their own.
        const windows = yield* windowCount(app);
        yield* pressInPage(app, url, "F12", []);
        yield* toolsBecome(app, url, true);
        assert.strictEqual(yield* windowCount(app), windows);

        // The menu's Dock side moves them into a window of their own, and back beside the page.
        const dockTo = (side: string) =>
          Effect.promise(async () => {
            await page.getByRole("button", { name: "Menu" }).first().click({ timeout: STEP });
            await page.getByRole("button", { name: side, exact: true }).click({ timeout: STEP });
            await page.keyboard.press("Escape");
          }).pipe(Effect.timeout(STEP));
        yield* dockTo("Undock into a separate window");
        yield* windowsBecome(app, windows + 1);
        yield* dockTo("Dock to bottom");
        yield* windowsBecome(app, windows);
        yield* toolsBecome(app, url, true);

        // With them open, the bot types, clicks and reads the page as it would without.
        yield* browser.tools
          .act(Server.by(bot.id), form.ref, {
            action: "type",
            locator: "#field",
            text: "hello",
          })
          .pipe(Effect.timeout(STEP));
        yield* browser.tools
          .act(Server.by(bot.id), form.ref, { action: "click", locator: "#press" })
          .pipe(Effect.timeout(STEP));
        yield* listed(url, (tab) => tab.title === "Pressed");
        const typed = yield* browser.tools
          .evaluate(Server.by(bot.id), {
            tab: form.ref,
            expression: `document.getElementById("field").value`,
          })
          .pipe(Effect.timeout(STEP));
        assert.strictEqual(typed.value, "hello");
        const read = yield* browser.tools
          .snapshot(Server.by(bot.id), { tab: form.ref })
          .pipe(Effect.timeout(STEP));
        assert.include(JSON.stringify(read), "Press");

        // Ctrl+Shift+I closes them, and the menu's Inspect opens them again.
        yield* pressInPage(app, url, "I", ["control", "shift"]);
        yield* toolsBecome(app, url, false);
        yield* rightClick(app, url);
        yield* Effect.promise(() =>
          page.getByRole("menuitem", { name: "Inspect", exact: true }).click({ timeout: STEP }),
        );
        yield* toolsBecome(app, url, true);

        // The bot goes on with them open again, once the person's right-click lets go of the tab
        // and it has seen the page as they left it.
        yield* listed(url, (tab) => tab.heldBy === null);
        yield* browser.tools
          .snapshot(Server.by(bot.id), { tab: form.ref })
          .pipe(Effect.timeout(STEP));
        yield* browser.tools
          .act(Server.by(bot.id), form.ref, {
            action: "type",
            locator: "#field",
            text: "again",
            clear: true,
          })
          .pipe(Effect.timeout(STEP));
        const again = yield* browser.tools
          .evaluate(Server.by(bot.id), {
            tab: form.ref,
            expression: `document.getElementById("field").value`,
          })
          .pipe(Effect.timeout(STEP));
        assert.strictEqual(again.value, "again");
      }),
    180_000,
  );
});
