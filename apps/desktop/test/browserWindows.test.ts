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
  releaseClosingWindow,
  STEP,
} from "./electron.ts";

// The desktop's browser in more than one window, as the person uses it: Ctrl+N
// opens a window with a tab of its own, and each window's strip draws its own
// tabs. A window the person names goes by its name, on the screen too, and
// keeps it. A tab moved to a new window leaves the one it was in, and its menu
// moves it to another window open, which it lists by name. A bot's new tab
// goes to the window used last. A window closed keeps its tabs for the bots on
// them. After a restart, the launcher opens every window again with the tabs it
// had. A tab dragged off a strip goes into the strip of another window of its
// kind where the pointer is, with the tabs selected with it or its group, and
// out again into a window of its own, its page as it was. Needs the web client
// built and a display (`xvfb-run`), as the smoke does. No real site is touched: every page is the fake site's, titled by its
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
    return { app, bot, profile, site, main, one, opened };
  });

/** A window's place for the drags, wide enough that five tabs keep their widest. */
const WIDE = { x: 0, y: 0, width: 1600, height: 500 };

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

/** Where the strip's tab named `name` is drawn in `page`, in its CSS pixels. */
const tabBox = (page: Page, name: string) =>
  Effect.promise(async () => {
    const box = await page.getByRole("tab", { name }).first().boundingBox({ timeout: STEP });
    if (box === null) throw new Error(`the tab ${name} is not drawn`);
    return box;
  });

/** The middle of the strip's tab named `name` in `page`, in its CSS pixels. */
const tabMiddle = (page: Page, name: string) =>
  tabBox(page, name).pipe(
    Effect.map((box) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 })),
  );

/** Puts `page`'s window at `bounds` on the screen. */
const placeWindow = (
  app: ElectronApplication,
  page: Page,
  bounds: { x: number; y: number; width: number; height: number },
) =>
  Effect.promise(async () =>
    (await app.browserWindow(page)).evaluate((window, bounds) => window.setBounds(bounds), bounds),
  );

/** `point`, in `page`'s CSS pixels, on the screen. */
const onScreen = (app: ElectronApplication, page: Page, point: { x: number; y: number }) =>
  contentOf(app, page).pipe(
    Effect.map((content) => ({ x: content.x + point.x, y: content.y + point.y })),
  );

/**
 * Presses the pointer on `point` on the screen in `page`, which keeps it,
 * and moves it on through `through`, in steps, as a hand does.
 */
const pressAndDrag = (
  app: ElectronApplication,
  page: Page,
  point: { x: number; y: number },
  through: ReadonlyArray<{ x: number; y: number }>,
) =>
  Effect.gen(function* () {
    yield* pointerTo(app, page, point);
    yield* Effect.promise(() => page.mouse.down());
    yield* dragOn(app, page, point, through);
  });

/** Moves the pointer `page` holds from `from` on through `through`, on the screen, in steps. */
const dragOn = (
  app: ElectronApplication,
  page: Page,
  from: { x: number; y: number },
  through: ReadonlyArray<{ x: number; y: number }>,
) =>
  Effect.gen(function* () {
    let at = from;
    for (const to of through) {
      const steps = 8;
      for (let step = 1; step <= steps; step += 1) {
        yield* pointerTo(app, page, {
          x: at.x + ((to.x - at.x) * step) / steps,
          y: at.y + ((to.y - at.y) * step) / steps,
        });
      }
      at = to;
    }
    return at;
  });

/** Runs `script` in the page of the tab at `url`, and answers what it gives. */
const inTab = (app: ElectronApplication, url: string, script: string) =>
  Effect.promise(() =>
    app.evaluate(
      ({ webContents }, { url, script }): Promise<unknown> =>
        webContents
          .getAllWebContents()
          .find((each) => each.getURL() === url)
          ?.executeJavaScript(script) ?? Promise.resolve(null),
      { url, script },
    ),
  );

/** The names of the tabs of the window whose page is `page`, in order, as the browser holds them. */
const windowNames = (page: Page) =>
  stateOf(page).pipe(
    Effect.map((state) => {
      const here = state.windows.find((window) => window.id === state.here);
      return here === undefined ? [] : namesIn(state, here);
    }),
  );

/** Opens a second window from `from` with Ctrl+N, on the fake site's tabs `names`. */
const secondWindow = (
  app: ElectronApplication,
  from: Page,
  site: string,
  names: ReadonlyArray<string>,
) =>
  Effect.gen(function* () {
    const before = yield* browserPages(app);
    yield* Effect.promise(() => from.keyboard.press("Control+n"));
    const pages = yield* until(browserPages(app), (pages) => pages.length === before.length + 1);
    const other = pages.find((page) => !before.includes(page));
    if (other === undefined) return yield* Effect.die("no second window opened");
    const [first, ...rest] = names;
    if (first !== undefined) yield* go(other, `${site}/${first}`);
    for (const name of rest) yield* ask(other, { _tag: "open", input: `${site}/${name}` });
    yield* until(stripOf(other), (drawn) => drawn.join() === names.join());
    return other;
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
        yield* tools.open(Server.by(bot.id), { url: `${site}/bot` }).pipe(Effect.orDie);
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
        // first, and the window it leaves, back where it was meanwhile, closes as it is let go.
        // Playwright's pointer keeps a drag out of the page holding it only right of and below the
        // page's start, where a real one keeps it anywhere: the first window goes lower right.
        yield* placeWindow(app, torn, { x: 0, y: 0, width: 800, height: 500 });
        yield* placeWindow(app, one, { x: 400, y: 300, width: 1200, height: 500 });
        const start = yield* onScreen(app, torn, yield* tabMiddle(torn, "two"));
        // Where the first window's strip starts.
        const target = yield* onScreen(app, one, { x: 12, y: 20 });
        yield* pressAndDrag(app, torn, start, [target]);
        yield* until(stripOf(one), (names) => names.join() === "two,one");
        const leftAt = yield* contentOf(app, torn);
        yield* releaseClosingWindow(app, torn, { x: target.x - leftAt.x, y: target.y - leftAt.y });
        yield* until(browserPages(app), (pages) => pages.length === 1);
        yield* until(stripOf(one), (names) => names.join() === "two,one");
        const state = yield* stateOf(one);
        assert.lengthOf(state.windows, 1);
      }),
    240_000,
  );

  it.effect(
    "takes a tab dragged onto another window's strip in where the pointer holds it, along it, out to a window of its own and in again, its page as it was",
    () =>
      Effect.gen(function* () {
        const { app, site, one } = yield* withTwoTabs("attach-bot", "j3-desktop-tab-attach-");
        const other = yield* secondWindow(app, one, site, ["three", "four"]);
        // Side by side, the strips at one height: from one strip the pointer goes straight onto the
        // other. Wide enough that every tab keeps its widest, wherever the dragged one goes.
        yield* placeWindow(app, one, WIDE);
        yield* placeWindow(app, other, { ...WIDE, x: WIDE.width });
        yield* inTab(app, `${site}/two`, "window.kept = 'kept'");
        const opened: Array<Page> = [];
        app.on("window", (page) => opened.push(page));

        // The tab two, dragged along the strip and out of the window onto the other's strip, goes in
        // between three and four, where the pointer holds it, and no window opens on the way.
        const start = yield* onScreen(app, one, yield* tabMiddle(one, "two"));
        const four = yield* tabBox(other, "four");
        const between = yield* onScreen(app, other, { x: four.x + 4, y: four.y + four.height / 2 });
        yield* pressAndDrag(app, one, start, [between]);
        yield* until(stripOf(other), (names) => names.join() === "three,two,four");
        yield* until(windowNames(other), (names) => names.includes("two"));
        assert.deepStrictEqual(yield* windowNames(one), ["one"]);
        assert.isEmpty(opened);

        // Along that strip, it follows the pointer, the others making room.
        const end = yield* onScreen(app, other, { x: four.x + four.width + 40, y: four.y + 10 });
        yield* dragOn(app, one, between, [end]);
        yield* until(stripOf(other), (names) => names.join() === "three,four,two");

        // Dragged off it, it leaves for a window of its own, which follows the pointer.
        const below = { x: end.x - 200, y: end.y + 260 };
        yield* dragOn(app, one, end, [below]);
        const torn = yield* until(browserPages(app), (pages) => pages.length === 3).pipe(
          Effect.map((pages) => pages.find((page) => page !== one && page !== other)),
        );
        assert.isDefined(torn);
        if (torn === undefined) return;
        yield* until(stripOf(torn), (names) => names.join() === "two");
        yield* until(stripOf(other), (names) => names.join() === "three,four");

        // Back over the strip, before three, it goes in there again, and the window it had closes.
        const three = yield* tabBox(other, "three");
        const first = yield* onScreen(app, other, { x: three.x + 4, y: three.y + 10 });
        yield* dragOn(app, one, below, [first]);
        yield* until(browserPages(app), (pages) => pages.length === 2);
        yield* until(stripOf(other), (names) => names.join() === "two,three,four");

        // Let go, it stays there, in front, with its page as it was: never loaded again.
        yield* Effect.promise(() => one.mouse.up());
        yield* until(windowNames(other), (names) => names.join() === "two,three,four");
        assert.deepStrictEqual(yield* windowNames(one), ["one"]);
        const after = yield* stateOf(other);
        assert.strictEqual(
          after.windows.find((window) => window.id === after.here)?.front,
          after.tabs.find((tab) => tab.title === "two")?.ref,
        );
        assert.strictEqual(yield* inTab(app, `${site}/two`, "window.kept"), "kept");
      }),
    240_000,
  );

  it.effect(
    "moves a group dragged by its chip, and tabs selected together, into another window's strip where they are let go",
    () =>
      Effect.gen(function* () {
        const { app, site, main, one } = yield* withTwoTabs(
          "group-drag-bot",
          "j3-desktop-group-drag-",
        );
        yield* ask(one, { _tag: "open", input: `${site}/five` });
        const three = yield* until(stateOf(one), (state) =>
          ["one", "two", "five"].every((name) => state.tabs.some((tab) => tab.title === name)),
        );
        const tab = (name: string) => three.tabs.find((each) => each.title === name)?.ref;
        const [first, second] = [tab("one"), tab("two")];
        if (first === undefined || second === undefined) return assert.fail("no tabs to group");
        yield* ask(main, { _tag: "groupTab", tab: first, group: null });
        const made = yield* until(stateOf(one), (state) =>
          state.windows.some((window) => window.groups.length === 1),
        );
        const trip = made.windows.flatMap((window) => window.groups)[0]?.id;
        if (trip === undefined) return assert.fail("no group was made");
        yield* ask(main, { _tag: "groupTab", tab: second, group: trip });
        yield* ask(main, { _tag: "editGroup", group: trip, title: "Trip" });
        yield* until(stripOf(one), (names) => names.join() === "one,two,five");
        const other = yield* secondWindow(app, one, site, ["three", "four"]);
        yield* placeWindow(app, one, WIDE);
        yield* placeWindow(app, other, { ...WIDE, y: WIDE.height + 100 });

        // The group, dragged by its chip onto the other strip between three and four, goes in there
        // whole, still the group it was.
        const chip = one.getByRole("button", { name: /^Trip ·/ });
        const box = yield* Effect.promise(() => chip.boundingBox({ timeout: STEP }));
        if (box === null) return assert.fail("the group's chip is not drawn");
        const start = yield* onScreen(app, one, {
          x: box.x + box.width / 2,
          y: box.y + box.height / 2,
        });
        const four = yield* tabBox(other, "four");
        const between = yield* onScreen(app, other, { x: four.x + 4, y: four.y + 10 });
        yield* pressAndDrag(app, one, start, [{ x: start.x, y: start.y + 200 }, between]);
        yield* until(stripOf(other), (names) => names.join() === "three,one,two,four");
        yield* Effect.promise(() => one.mouse.up());
        const moved = yield* until(stateOf(other), (state) => {
          const here = state.windows.find((window) => window.id === state.here);
          return here !== undefined && namesIn(state, here).join() === "three,one,two,four";
        });
        const there = moved.windows.find((window) => window.id === moved.here);
        assert.deepStrictEqual(
          there?.groups.map((group) => group.title),
          ["Trip"],
        );
        assert.deepStrictEqual(
          moved.tabs.filter((each) => each.group === trip).map((each) => each.title),
          ["one", "two"],
        );
        yield* until(windowNames(one), (names) => names.join() === "five");

        // Three and four, selected together and dragged by four onto the first window's strip well
        // after five, go there together, in their order.
        yield* Effect.promise(async () => {
          await other.getByRole("tab", { name: "three" }).first().click({ timeout: STEP });
          await other
            .getByRole("tab", { name: "four" })
            .first()
            .click({ modifiers: ["Control"], timeout: STEP });
        });
        yield* until(stateOf(other), (state) =>
          state.windows.some((window) => window.id === state.here && window.selected.length === 2),
        );
        const held = yield* onScreen(app, other, yield* tabMiddle(other, "four"));
        const five = yield* tabBox(one, "five");
        const after = yield* onScreen(app, one, { x: five.x + 3 * five.width, y: five.y + 10 });
        yield* pressAndDrag(app, other, held, [{ x: held.x, y: held.y - 200 }, after]);
        yield* until(stripOf(one), (names) => names.join() === "five,three,four");
        yield* Effect.promise(() => other.mouse.up());
        yield* until(windowNames(one), (names) => names.join() === "five,three,four");
        assert.deepStrictEqual(yield* windowNames(other), ["one", "two"]);
      }),
    240_000,
  );

  it.effect(
    "keeps private tabs and shared ones apart however they are dragged",
    () =>
      Effect.gen(function* () {
        const { app, site, one } = yield* withTwoTabs(
          "private-drag-bot",
          "j3-desktop-private-drag-",
        );
        const opened = app.waitForEvent("window", {
          predicate: (each) => URL.parse(each.url())?.pathname === "/browser",
          timeout: STEP,
        });
        yield* Effect.promise(() => one.keyboard.press("Control+Shift+N"));
        const hidden = yield* Effect.promise(() => opened);
        yield* go(hidden, `${site}/secret`);
        yield* until(stripOf(hidden), (names) => names.join() === "secret");
        yield* placeWindow(app, one, WIDE);
        yield* placeWindow(app, hidden, { ...WIDE, y: WIDE.height + 100 });

        // The private window's tab, dragged onto the shared window's strip, does not go in: its
        // window follows the pointer there, and stays where it is let go.
        const secret = yield* onScreen(app, hidden, yield* tabMiddle(hidden, "secret"));
        const two = yield* tabBox(one, "two");
        const onShared = yield* onScreen(app, one, { x: two.x + 4, y: two.y + 10 });
        yield* pressAndDrag(app, hidden, secret, [onShared]);
        yield* Effect.promise(() => hidden.mouse.up());
        yield* until(windowNames(hidden), (names) => names.join() === "secret");
        assert.deepStrictEqual(yield* windowNames(one), ["one", "two"]);
        assert.deepStrictEqual(yield* stripOf(one), ["one", "two"]);

        // A shared tab dragged onto the private window's strip does not go in either: it gets a
        // window of its own, shared.
        yield* placeWindow(app, hidden, { ...WIDE, y: WIDE.height + 100 });
        const start = yield* onScreen(app, one, yield* tabMiddle(one, "two"));
        const onPrivate = yield* onScreen(app, hidden, yield* tabMiddle(hidden, "secret"));
        yield* pressAndDrag(app, one, start, [onPrivate]);
        yield* Effect.promise(() => one.mouse.up());
        const pages = yield* until(browserPages(app), (pages) => pages.length === 3);
        const torn = pages.find((page) => page !== one && page !== hidden);
        assert.isDefined(torn);
        if (torn === undefined) return;
        yield* until(windowNames(torn), (names) => names.join() === "two");
        const tornState = yield* stateOf(torn);
        assert.strictEqual(
          tornState.windows.find((window) => window.id === tornState.here)?.kind,
          "shared",
        );
        assert.deepStrictEqual(yield* windowNames(hidden), ["secret"]);
        assert.deepStrictEqual(yield* windowNames(one), ["one"]);
      }),
    240_000,
  );
});
