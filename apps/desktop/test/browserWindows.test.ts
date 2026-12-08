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
// tabs. A window the person names goes by its name, on the screen too, and
// keeps it. A tab moved to a new window leaves the one it was in, and its menu
// moves it to another window open, which it lists by name. A bot's new tab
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

/**
 * The app, paired with the test's server and its browser open on a bot
 * named by `command`, in one window with the fake site's tabs one and two.
 */
const withTwoTabs = (command: string, prefix: string) =>
  Effect.gen(function* () {
    const origin = yield* Server.origin;
    const bot = yield* (yield* Server.Bots).create({
      commandId: CommandId.make(command),
      draft: { name: "Windows Bot", job: "" },
    });
    const { code } = yield* (yield* Server.Devices).startPairing;
    const fs = yield* FileSystem.FileSystem;
    const profile = yield* fs.makeTempDirectoryScoped({ prefix });
    const server = yield* Schema.decodeEffect(ServerOrigin)(origin.origin);
    const site = yield* fakeSite(SITE_PAGE);
    const app = yield* launch(profile, [linkTo({ _tag: "pair", server, code })]);
    const main = yield* mainWindow(app);
    yield* pairFromLink(main);
    yield* Effect.promise(() => main.getByText(bot.profile.name).first().click({ timeout: STEP }));
    const one = yield* openBrowser(app, main);
    yield* go(one, `${site}/one`);
    yield* ask(one, { _tag: "open", input: `${site}/two` });
    const opened = yield* until(stateOf(one), (state) =>
      ["one", "two"].every((name) => state.tabs.some((tab) => tab.title === name)),
    );
    return { app, bot, profile, site, one, opened };
  });

/** Where `page`'s window has its content on the screen. Every browser window loads the same page. */
const contentOf = (app: ElectronApplication, page: Page) =>
  Effect.promise(async () =>
    (await app.browserWindow(page)).evaluate((window) => window.getContentBounds()),
  );

/**
 * Moves the pointer `page` holds to `point` on the screen, at a zoom of 1. A real pointer stays
 * where it is on the screen as the window under it moves, so its place in the page is read again
 * from where the window is now.
 */
const pointerTo = (app: ElectronApplication, page: Page, point: { x: number; y: number }) =>
  Effect.gen(function* () {
    const content = yield* contentOf(app, page);
    yield* Effect.promise(() => page.mouse.move(point.x - content.x, point.y - content.y));
  });

/** The middle of the strip's tab named `name` in `page`, in its CSS pixels. */
const tabMiddle = (page: Page, name: string) =>
  Effect.promise(async () => {
    const box = await page.getByRole("tab", { name }).first().boundingBox({ timeout: STEP });
    if (box === null) throw new Error(`the tab ${name} is not drawn`);
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  });

it.layer(Layer.mergeAll(Server.layer(Layer.empty), NodeServices.layer), {
  excludeTestServices: true,
})("desktop browser's windows", (it) => {
  it.effect(
    "opens a second window, names it, moves a tab to a new one and to another, puts a bot's tab in the window used last, keeps a closed window's tabs, and opens every window again after a restart",
    () =>
      Effect.gen(function* () {
        const { tools } = yield* Server.Browser;
        const {
          app: first,
          bot,
          profile,
          site,
          one,
          opened,
        } = yield* withTwoTabs("windows-bot", "j3-desktop-windows-");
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

        // Named from its menu, the second window goes by its name, on the screen too.
        yield* Effect.promise(async () => {
          await other.getByRole("button", { name: "Menu" }).click({ timeout: STEP });
          await other.getByRole("menuitem", { name: "Name window…" }).click({ timeout: STEP });
          await other.getByRole("textbox", { name: "Name this window" }).fill("Research");
          await other.getByRole("button", { name: "Save" }).click({ timeout: STEP });
        });
        yield* until(
          Effect.promise(() => other.title()),
          (title) => title === "Research",
        );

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

        // The tab's menu lists the other windows open, by their names, and moves the tab to one.
        yield* Effect.promise(async () => {
          await moved
            .getByRole("tab", { name: "two" })
            .first()
            .click({ button: "right", timeout: STEP });
          await moved
            .getByRole("menuitem", { name: "Move tab to another window" })
            .hover({ timeout: STEP });
          await moved
            .getByRole("menuitem", { name: "Research", exact: true })
            .click({ timeout: STEP });
        });
        yield* until(stripOf(other), (names) => names.join() === "three,two");
        yield* until(stripOf(moved), (names) => names.join() === "bot");

        // Ctrl+Shift+W closes that window; its tabs stay, for the bot on one of them.
        // The window is gone before the keys come up, which Playwright reports as a failed press:
        // the windows left show whether it closed.
        yield* Effect.promise(() => moved.keyboard.press("Control+Shift+w").catch(() => undefined));
        yield* until(browserPages(first), (pages) => pages.length === 2);
        const kept = yield* until(stateOf(one), (state) =>
          state.windows.some((window) => !window.open),
        );
        assert.deepStrictEqual(layoutOf(kept), [["bot"], ["one"], ["three", "two"]]);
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
          [["bot"], ["one"], ["three", "two"]],
        );
        // The second window kept its name.
        const research = after.windows.find((window) =>
          window.tabs.some((ref) => after.tabs.find((tab) => tab.ref === ref)?.title === "three"),
        );
        assert.strictEqual(research?.name, "Research");
        assert.deepStrictEqual(
          after.windows.filter((window) => window !== research).map((window) => window.name),
          ["", ""],
        );
      }),
    240_000,
  );

  it.effect(
    "tears a tab dragged off the strip into a window of its own, and a window's only tab dragged onto another strip goes in there where it is let go",
    () =>
      Effect.gen(function* () {
        const { app, one } = yield* withTwoTabs("drag-bot", "j3-desktop-tab-drag-");

        // The tab two, dragged well below the strip and let go, gets a window of its own there.
        const grab = yield* tabMiddle(one, "two");
        yield* Effect.promise(async () => {
          await one.mouse.move(grab.x, grab.y);
          await one.mouse.down();
          await one.mouse.move(grab.x, grab.y + 20, { steps: 4 });
          await one.mouse.move(grab.x + 60, grab.y + 220, { steps: 8 });
          await one.mouse.up();
        });
        const pages = yield* until(browserPages(app), (pages) => pages.length === 2);
        const torn = pages.find((page) => page !== one);
        assert.isDefined(torn);
        yield* until(stripOf(torn), (names) => names.join() === "two");
        yield* until(stripOf(one), (names) => names.join() === "one");
        // It opened where it was let go: below the first window's strip, not over it.
        const firstAt = yield* contentOf(app, one);
        const tornAt = yield* contentOf(app, torn);
        assert.isAbove(tornAt.y, firstAt.y + 100);

        // Its only tab, dragged onto the first window's strip before the tab one, goes in there
        // first, and the window it leaves closes.
        // The window follows the pointer, so the pointer moves on the screen, not in its page.
        const held = yield* tabMiddle(torn, "two");
        const start = { x: tornAt.x + held.x, y: tornAt.y + held.y };
        // Where the first window's strip starts.
        const target = { x: firstAt.x + 12, y: firstAt.y + 20 };
        yield* pointerTo(app, torn, start);
        yield* Effect.promise(() => torn.mouse.down());
        const steps = 10;
        for (let step = 1; step <= steps; step += 1) {
          yield* pointerTo(app, torn, {
            x: start.x + ((target.x - start.x) * step) / steps,
            y: start.y + ((target.y - start.y) * step) / steps,
          });
        }
        yield* Effect.promise(() => torn.mouse.up());
        yield* until(browserPages(app), (pages) => pages.length === 1);
        yield* until(stripOf(one), (names) => names.join() === "two,one");
        const state = yield* stateOf(one);
        assert.lengthOf(state.windows, 1);
      }),
    240_000,
  );
});
