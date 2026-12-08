// SPDX-License-Identifier: AGPL-3.0-or-later
import { CommandId, ServerOrigin, ThemeId } from "@j3-bots/contracts";
import { BRIDGE_KEY, DesktopBrowserCommand } from "@j3-bots/desktop-bridge";
import * as Server from "@j3-bots/server/testing";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as NodeServices from "@effect/platform-node/NodeServices";
import type { ElectronApplication, Page } from "playwright-core";
import { launch, linkTo, mainWindow, openBrowser, pairFromLink, STEP } from "./electron.ts";

// The person's look in every window of the desktop app (decision 0149): a pick
// made in the main window shows in the browser's window as it opens, and a
// pick made on another device reaches every window already open, their
// windows' fill too, so none shows the old look as it resizes or shows again.
// Needs the web client built and a display (`xvfb-run`), as the smoke does.

/** What `page`'s window shows of the look: its page's appearance and theme, and its window's fill. */
const lookOf = (app: ElectronApplication, page: Page) =>
  Effect.promise(async () => ({
    ...(await page.evaluate(() => ({
      dark: document.documentElement.classList.contains("dark"),
      theme: document.documentElement.dataset.theme ?? null,
    }))),
    fill: await (await app.browserWindow(page)).evaluate((window) => window.getBackgroundColor()),
  }));

type Look = Effect.Success<ReturnType<typeof lookOf>>;

const until = <A>(read: Effect.Effect<A>, done: (value: A) => boolean) =>
  read.pipe(
    Effect.repeat({ until: done, schedule: Schedule.spaced("100 millis") }),
    Effect.timeout(STEP),
  );

const encodeCommand = Schema.encodeSync(DesktopBrowserCommand);

/** Asks the browser for `command` from `page`, as its controls and keys do. */
const ask = (page: Page, command: DesktopBrowserCommand) =>
  Effect.promise(() =>
    page.evaluate(
      ({ key, command }) => {
        const bridge: unknown = Reflect.get(window, key);
        const send: unknown =
          typeof bridge === "object" && bridge !== null
            ? Reflect.get(bridge, "browserCommand")
            : null;
        if (typeof send === "function") send(command);
      },
      { key: BRIDGE_KEY, command: encodeCommand(command) },
    ),
  );

/** The pages of the browser's open windows. */
const browserPages = (app: ElectronApplication) =>
  Effect.sync(() => app.windows().filter((page) => URL.parse(page.url())?.pathname === "/browser"));

it.layer(Layer.mergeAll(Server.layer(Layer.empty), NodeServices.layer), {
  excludeTestServices: true,
})("the person's look across the desktop app's windows", (it) => {
  it.effect(
    "shows the look picked in the main window in the browser's, and one picked on another device in every window open",
    () =>
      Effect.gen(function* () {
        const origin = yield* Server.origin;
        const bot = yield* (yield* Server.Bots).create({
          commandId: CommandId.make("look-bot"),
          draft: { name: "Look Bot", job: "" },
        });
        const { code } = yield* (yield* Server.Devices).startPairing;
        const fs = yield* FileSystem.FileSystem;
        const profile = yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-look-" });
        const server = yield* Schema.decodeEffect(ServerOrigin)(origin.origin);
        const app = yield* launch(profile, [linkTo({ _tag: "pair", server, code })]);
        const main = yield* mainWindow(app);
        yield* pairFromLink(main);

        // Dark, picked in the main window's Settings.
        yield* Effect.promise(async () => {
          await main.getByText(bot.profile.name).first().click({ timeout: STEP });
          await main.getByRole("button", { name: "Settings" }).click({ timeout: STEP });
          await main
            .getByRole("navigation", { name: "Settings sections" })
            .getByRole("button", { name: "Appearance" })
            .click({ timeout: STEP });
          await main.getByRole("radio", { name: "Dark" }).click({ timeout: STEP });
          await main.keyboard.press("Escape");
        });
        const dark = yield* until(lookOf(app, main), (look) => look.dark);

        // The browser's window opens in it, filled as the main window is.
        const browser = yield* openBrowser(app, main);
        assert.deepStrictEqual(yield* lookOf(app, browser), dark);

        // Light and Ocean, picked on another device, reach both windows, and their fill.
        const themes = yield* Server.Themes;
        yield* themes.setAppearance({
          commandId: CommandId.make("look-light"),
          appearance: "light",
        });
        yield* themes.setDefault({
          commandId: CommandId.make("look-ocean"),
          themeId: ThemeId.make("oceano"),
        });
        const shows = (look: Look) => !look.dark && look.theme === "oceano";
        const light = yield* until(
          lookOf(app, main),
          (look) => shows(look) && look.fill !== dark.fill,
        );
        yield* until(lookOf(app, browser), (look) => shows(look) && look.fill === light.fill);

        // A window opened since paints in it too.
        yield* ask(browser, { _tag: "newWindow", kind: "shared" });
        const pages = yield* until(browserPages(app), (pages) => pages.length === 2);
        const second = pages.find((page) => page !== browser);
        assert.isDefined(second);
        const painted = yield* until(lookOf(app, second), shows);
        assert.deepStrictEqual(painted, light);
      }),
    { timeout: STEP * 8 },
  );
});
