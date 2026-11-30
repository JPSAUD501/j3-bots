// SPDX-License-Identifier: AGPL-3.0-or-later
import { CommandId, ServerOrigin } from "@j3-bots/contracts";
import {
  BRIDGE_KEY,
  DesktopBrowserCommand,
  DesktopBrowserState,
  type DesktopBrowserWindow,
} from "@j3-bots/desktop-bridge";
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

// The desktop's browser in more than one window, as the person uses it: Ctrl+N
// opens a window with a tab of its own, and each window's strip draws its own
// tabs. A tab moved to a new window leaves the one it was in. A bot's new tab
// goes to the window used last. A window closed keeps its tabs for the bots on
// them. After a restart, the launcher opens every window again with the tabs it
// had. Needs the web client built and a display (`xvfb-run`), as the smoke
// does. No real site is touched: every page is the fake site's, titled by its
// path.

const SITE_PAGE = `<!doctype html><html><head><script>
document.title = decodeURIComponent(location.pathname.slice(1)) || "home";
</script></head><body><h1>Fake page</h1></body></html>`;

const encodeCommand = Schema.encodeSync(DesktopBrowserCommand);
const decodeState = Schema.decodeUnknownEffect(DesktopBrowserState);

/** The browser's state, as `page` reads it from its bridge: `here` is that page's window. */
const stateOf = (page: Page) =>
  Effect.promise(() =>
    page.evaluate((key) => {
      const bridge: unknown = Reflect.get(window, key);
      const read: unknown =
        typeof bridge === "object" && bridge !== null ? Reflect.get(bridge, "browserState") : null;
      return typeof read === "function" ? Promise.resolve(read()) : null;
    }, BRIDGE_KEY),
  ).pipe(Effect.flatMap(decodeState), Effect.orDie);

/** Asks the browser for `command` from `page`, as its controls do. */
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

/** The tabs of `page`'s strip as it draws them, from the start, by their names. */
const stripOf = (page: Page) =>
  Effect.promise(() =>
    page.evaluate(() =>
      [...document.querySelectorAll('[role="tablist"] [role="tab"]')]
        .map((tab) => ({ x: tab.getBoundingClientRect().x, name: tab.textContent }))
        .toSorted((a, b) => a.x - b.x)
        .map((tab) => tab.name.split(" · ")[0] ?? ""),
    ),
  );

/** The pages of the browser's open windows. */
const browserPages = (app: ElectronApplication) =>
  Effect.sync(() => app.windows().filter((page) => URL.parse(page.url())?.pathname === "/browser"));

/** The names of `window`'s tabs, in order, as `state` holds them. */
const namesIn = (state: DesktopBrowserState, window: DesktopBrowserWindow) =>
  window.tabs.map((ref) => state.tabs.find((tab) => tab.ref === ref)?.title ?? "");

/** The names of each window's tabs, in order, the windows sorted by their first tab. */
const layoutOf = (state: DesktopBrowserState) =>
  state.windows
    .map((window) => namesIn(state, window))
    .toSorted((a, b) => a.join().localeCompare(b.join()));

it.layer(Layer.mergeAll(Server.layer(Layer.empty), NodeServices.layer), {
  excludeTestServices: true,
})("desktop browser's windows", (it) => {
  it.effect(
    "opens a second window, moves a tab to a new one, puts a bot's tab in the window used last, keeps a closed window's tabs, and opens every window again after a restart",
    () =>
      Effect.gen(function* () {
        const origin = yield* Server.origin;
        const { tools } = yield* Server.Browser;
        const bot = yield* (yield* Server.Bots).create({
          commandId: CommandId.make("windows-bot"),
          draft: { name: "Windows Bot", job: "" },
        });
        const { code } = yield* (yield* Server.Devices).startPairing;
        const fs = yield* FileSystem.FileSystem;
        const profile = yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-windows-" });
        const server = yield* Schema.decodeEffect(ServerOrigin)(origin.origin);
        const site = yield* fakeSite(SITE_PAGE);
        const until = <A>(read: Effect.Effect<A>, done: (value: A) => boolean) =>
          read.pipe(
            Effect.repeat({ until: done, schedule: Schedule.spaced("100 millis") }),
            Effect.timeout(STEP),
          );
        /** Types `address` into `page`'s address bar and goes there. */
        const go = (page: Page, address: string) =>
          Effect.promise(async () => {
            const bar = page.getByRole("combobox", { name: "Search or type an address" });
            await bar.first().click({ timeout: STEP });
            await page.keyboard.insertText(address);
            await page.keyboard.press("Enter");
          });

        const first = yield* launch(profile, [linkTo({ _tag: "pair", server, code })]);
        const main = yield* mainWindow(first);
        yield* pairFromLink(main);
        yield* Effect.promise(() =>
          main.getByText(bot.profile.name).first().click({ timeout: STEP }),
        );
        const one = yield* openBrowser(first, main);
        yield* go(one, `${site}/one`);
        yield* ask(one, { _tag: "open", input: `${site}/two`, private: false });
        const opened = yield* until(stateOf(one), (state) => state.tabs.length === 2);
        const two = opened.tabs.find((tab) => tab.url === `${site}/two`);
        assert.isDefined(two);

        // Ctrl+N opens a second window, with a new tab of its own; each strip draws its own tabs.
        yield* Effect.promise(() => one.keyboard.press("Control+n"));
        const pages = yield* until(browserPages(first), (pages) => pages.length === 2);
        const other = pages.find((page) => page !== one);
        assert.isDefined(other);
        yield* go(other, `${site}/three`);
        const both = yield* until(stateOf(other), (state) =>
          state.tabs.some((tab) => tab.title === "three"),
        );
        assert.lengthOf(both.windows, 2);
        const here = both.windows.find((window) => window.id === both.here);
        assert.isDefined(here);
        assert.deepStrictEqual(namesIn(both, here), ["three"]);
        yield* until(stripOf(other), (names) => names.join() === "three");
        assert.deepStrictEqual(yield* stripOf(one), ["one", "two"]);

        // The tab two goes to a new window of its own, in front there; the first keeps one.
        yield* ask(one, { _tag: "moveToWindow", tab: two.ref, to: null });
        const three = yield* until(browserPages(first), (pages) => pages.length === 3);
        const moved = three.find((page) => page !== one && page !== other);
        assert.isDefined(moved);
        yield* until(stripOf(moved), (names) => names.join() === "two");
        yield* until(stripOf(one), (names) => names.join() === "one");
        const movedState = yield* stateOf(moved);
        const movedWindow = movedState.windows.find((window) => window.id === movedState.here);
        assert.strictEqual(movedWindow?.front, two.ref);

        // A bot's new tab goes to the window used last: the one the tab just moved to.
        yield* tools.open(bot.id, { url: `${site}/bot` }).pipe(Effect.orDie);
        yield* until(stripOf(moved), (names) => names.join() === "two,bot");

        // Ctrl+Shift+W closes that window; its tabs stay, for the bot on one of them.
        // The window is gone before the keys come up, which Playwright reports as a failed press:
        // the windows left show whether it closed.
        yield* Effect.promise(() => moved.keyboard.press("Control+Shift+w").catch(() => undefined));
        yield* until(browserPages(first), (pages) => pages.length === 2);
        const kept = yield* until(stateOf(one), (state) =>
          state.windows.some((window) => !window.open),
        );
        assert.deepStrictEqual(layoutOf(kept), [["one"], ["three"], ["two", "bot"]]);
        yield* Effect.promise(() => first.close());

        // Started again, the launcher opens every window with the tabs it had.
        const second = yield* launch(profile);
        const again = yield* mainWindow(second);
        yield* openBrowser(second, again);
        yield* until(browserPages(second), (pages) => pages.length === 3);
        const after = yield* until(
          stateOf(again),
          (state) =>
            state.windows.length === 3 &&
            state.windows.every((window) => window.open) &&
            state.tabs.filter((tab) => tab.url.startsWith(site)).length === 4,
        );
        assert.deepStrictEqual(
          layoutOf({
            ...after,
            tabs: after.tabs.map((tab) => ({ ...tab, title: new URL(tab.url).pathname.slice(1) })),
          }),
          [["one"], ["three"], ["two", "bot"]],
        );
      }),
    240_000,
  );
});
