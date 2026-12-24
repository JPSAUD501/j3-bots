// SPDX-License-Identifier: AGPL-3.0-or-later
import { CommandId, ServerOrigin } from "@j3-bots/contracts";
import { BRIDGE_KEY, DesktopBrowserCommand, DesktopBrowserState } from "@j3-bots/desktop-bridge";
import * as Server from "@j3-bots/server/testing";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as NodeServices from "@effect/platform-node/NodeServices";
import type { Page } from "playwright-core";
import {
  fakeSite,
  launch,
  linkTo,
  mainWindow,
  openBrowser,
  pairFromLink,
  STEP,
} from "./electron.ts";

// The desktop browser's tab strip, in its own window, as the person uses it
// with the mouse and the keys: a tab dragged along the strip goes where it is
// let go. A pinned tab goes first, narrow, and Ctrl+W leaves it. A page
// playing sound shows a speaker that mutes it. Twelve tabs in a narrow window
// all show, and under reduced motion the strip jumps rather than moves. The
// window closing keeps its tabs for the bots on them. A tab closed, or a
// group closed whole, opens again with its pages to go back to, as a
// duplicate does. Needs the web client
// built and a display (`xvfb-run`), as the smoke does. No real site is
// touched: every page is the fake site's, titled by its path.

const SITE_PAGE = `<!doctype html><html><head><script>
const name = decodeURIComponent(location.pathname.slice(1)) || "home";
document.title = name;
if (name === "sound") {
  const audio = new AudioContext();
  const tone = audio.createOscillator();
  const gain = audio.createGain();
  gain.gain.value = 0.1;
  tone.connect(gain).connect(audio.destination);
  tone.start();
}
</script></head><body><h1>Fake page</h1></body></html>`;

const encodeCommand = Schema.encodeSync(DesktopBrowserCommand);
const decodeState = Schema.decodeUnknownEffect(DesktopBrowserState);

/** The browser's state, as the window's page reads it from its bridge. */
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

/** The names of the tabs, in order, as the browser's state holds them. */
const namesOf = (state: DesktopBrowserState) => state.tabs.map((tab) => tab.title);

const tabNamed = (state: DesktopBrowserState, name: string) =>
  state.tabs.find((tab) => tab.title === name);

/** The box of the strip's tab named `name`, in `page`'s CSS pixels. */
const tabBox = (page: Page, name: string) =>
  Effect.promise(async () => {
    const box = await page.getByRole("tab", { name }).first().boundingBox({ timeout: STEP });
    if (box === null) throw new Error(`the tab ${name} is not drawn`);
    return box;
  });

/** How wide the strip draws the tab named `name`, folded or not: its slot, around its button. */
const widthOf = (page: Page, name: string) =>
  Effect.promise(() =>
    page.evaluate(
      (name) =>
        [...document.querySelectorAll('[role="tablist"] [role="tab"]')]
          .find((tab) => tab.textContent.split(" · ")[0] === name)
          ?.parentElement?.getBoundingClientRect().width ?? -1,
      name,
    ),
  );

const middle = (box: { x: number; y: number; width: number; height: number }) => ({
  x: box.x + box.width / 2,
  y: box.y + box.height / 2,
});

/**
 * The app, paired with the test's server, its browser's window open, and the
 * fake site: what each check of the strip starts from.
 */
const begin = (name: string, botName: string) =>
  Effect.gen(function* () {
    const origin = yield* Server.origin;
    const bot = yield* (yield* Server.Bots).create({
      commandId: CommandId.make(`${name}-bot`),
      draft: { name: botName, job: "" },
    });
    const { code } = yield* (yield* Server.Devices).startPairing;
    const fs = yield* FileSystem.FileSystem;
    const profile = yield* fs.makeTempDirectoryScoped({ prefix: `j3-desktop-${name}-` });
    const server = yield* Schema.decodeEffect(ServerOrigin)(origin.origin);
    const site = yield* fakeSite(SITE_PAGE);

    const app = yield* launch(profile, [linkTo({ _tag: "pair", server, code })]);
    const main = yield* mainWindow(app);
    yield* pairFromLink(main);
    yield* Effect.promise(() => main.getByText(bot.profile.name).first().click({ timeout: STEP }));
    const page = yield* openBrowser(app, main);
    const until = <A>(read: Effect.Effect<A>, done: (value: A) => boolean) => {
      let last: A | undefined;
      return read.pipe(
        Effect.tap((value) =>
          Effect.sync(() => {
            last = value;
          }),
        ),
        Effect.repeat({ until: done, schedule: Schedule.spaced("100 millis") }),
        Effect.timeout(STEP),
        // What the window showed, for the CI run's artifacts, and what was read last.
        Effect.tapError(() =>
          Effect.promise(() =>
            page
              .screenshot({ path: `${import.meta.dirname}/../smoke-failure.png` })
              .catch(() => undefined),
          ),
        ),
        Effect.catch(() => Effect.die(`Still ${JSON.stringify(last)} after ${STEP} ms`)),
      );
    };
    const state = () => stateOf(main);
    const open = (name: string) => ask(page, { _tag: "open", input: `${site}/${name}` });
    return { app, page, site, until, state, open, bot };
  });

it.layer(Layer.mergeAll(Server.layer(Layer.empty), NodeServices.layer), {
  excludeTestServices: true,
})("desktop browser's tab strip", (it) => {
  it.effect(
    "reorders by drag, pins, mutes, fits twelve tabs, keeps still under reduced motion, and keeps its tabs as its window closes",
    () =>
      Effect.gen(function* () {
        const { app, page, site, until, state, open } = yield* begin("tabs", "Tabs Bot");
        // About 700 pixels of strip: narrow enough for twelve tabs to shrink.
        yield* Effect.promise(async () =>
          (await app.browserWindow(page)).evaluate((window) =>
            window.setBounds({ x: 0, y: 0, width: 800, height: 700 }),
          ),
        );
        yield* Effect.promise(async () => {
          // It opens on a new tab, its address waiting for what is typed.
          await page.getByRole("tab", { name: "New tab" }).waitFor({ timeout: STEP });
          await page.waitForFunction(
            () => document.activeElement?.getAttribute("role") === "combobox",
            null,
            { timeout: STEP },
          );
          await page.keyboard.insertText(`${site}/one`);
          await page.keyboard.press("Enter");
        });
        // Three of the site's pages, the first in that new tab.
        yield* until(state(), (now) => namesOf(now).join() === "one");
        // The second from Ctrl+T, its address typed and sent at once, as a person types: the keys
        // are the new tab's, as Chrome's address bar has them, though the first tab's address had
        // them and the app opens the new tab a moment later.
        yield* Effect.promise(async () => {
          await page
            .getByRole("combobox", { name: "Search or type an address" })
            .first()
            .click({ timeout: STEP });
          await page.keyboard.press("Control+t");
          await page.keyboard.insertText(`${site}/two`);
          await page.keyboard.press("Enter");
        });
        yield* until(state(), (now) => namesOf(now).join() === "one,two");
        yield* open("three");
        yield* until(state(), (now) => namesOf(now).join() === "one,two,three");
        yield* until(stripOf(page), (names) => names.join() === "one,two,three");

        // The first tab, dragged past the middle of the third, goes after it.
        const first = yield* tabBox(page, "one");
        const third = yield* tabBox(page, "three");
        yield* Effect.promise(async () => {
          const from = middle(first);
          await page.mouse.move(from.x, from.y);
          await page.mouse.down();
          await page.mouse.move(third.x + third.width - 4, from.y, { steps: 12 });
          await page.mouse.up();
        });
        yield* until(state(), (now) => namesOf(now).join() === "two,three,one");
        yield* until(stripOf(page), (names) => names.join() === "two,three,one");

        // Maximized, the tabs reach the window's top edge, as Chrome's do: a press on the top
        // pixel row, above where a tab is drawn, brings it in front. The display the check runs
        // on has no window manager to maximize the window, so the window says it is maximized.
        const maximized = (on: boolean) =>
          Effect.promise(async () =>
            (await app.browserWindow(page)).evaluate((window, on) => {
              if (on) window.isMaximized = () => true;
              else Reflect.deleteProperty(window, "isMaximized");
              window.emit(on ? "maximize" : "unmaximize");
            }, on),
          );
        yield* maximized(true);
        const atTop = yield* until(tabBox(page, "three"), (box) => box.y === 0);
        yield* Effect.promise(() => page.mouse.click(middle(atTop).x, 0));
        yield* Effect.promise(() =>
          page.getByRole("tab", { name: "three", selected: true }).waitFor({ timeout: STEP }),
        );
        yield* maximized(false);
        yield* until(tabBox(page, "three"), (box) => box.y > 0);

        // Pinned, it goes first and narrow, and Ctrl+W leaves it: the next press closes another.
        const one = tabNamed(yield* state(), "one");
        if (one === undefined) return assert.fail("the tab one is gone");
        yield* ask(page, { _tag: "pin", tab: one.ref, pinned: true });
        yield* until(state(), (now) => namesOf(now).join() === "one,two,three");
        yield* until(stripOf(page), (names) => names.join() === "one,two,three");
        const pinned = yield* until(tabBox(page, "one"), (box) => box.width <= 40);
        assert.isBelow(pinned.width, (yield* tabBox(page, "two")).width);
        // Ctrl+W closes the tab the strip shows in front, so each press waits for the strip to show it.
        const closeByKey = (name: string) =>
          Effect.promise(async () => {
            await page.getByRole("tab", { name }).first().click({ timeout: STEP });
            await page
              .getByRole("tab", { name, selected: true })
              .first()
              .waitFor({ timeout: STEP });
            await page.keyboard.press("Control+w");
          });
        yield* closeByKey("one");
        yield* closeByKey("three");
        yield* until(state(), (now) => namesOf(now).join() === "one,two");

        // A page playing sound shows a speaker, which mutes it.
        yield* open("sound");
        const mute = page.getByRole("button", { name: "Mute tab" });
        yield* Effect.promise(() => mute.first().click({ timeout: STEP }));
        yield* until(state(), (now) => tabNamed(now, "sound")?.muted === true);
        const muted = yield* Effect.promise(() =>
          app.evaluate(
            ({ webContents }, site) =>
              webContents
                .getAllWebContents()
                .find((contents) => contents.getURL() === `${site}/sound`)
                ?.isAudioMuted(),
            site,
          ),
        );
        assert.isTrue(muted);
        yield* Effect.promise(() =>
          page.getByRole("button", { name: "Unmute tab" }).first().waitFor({ timeout: STEP }),
        );

        // Twelve tabs in the narrow window: every one in the strip, with no list to open.
        for (let index = 4; index <= 12; index += 1) yield* open(`tab-${index}`);
        // The last one named by its page, as the check closes it by that name.
        const twelve = yield* until(
          state(),
          (now) => now.tabs.length === 12 && tabNamed(now, "tab-12") !== undefined,
        );
        // Every one of the twelve in view, none behind a scroll.
        yield* until(
          Effect.promise(() =>
            page.evaluate(() => {
              const list = document.querySelector('[role="tablist"]');
              if (list === null) return 0;
              const room = list.getBoundingClientRect();
              return [...list.querySelectorAll('[role="tab"]')].filter((tab) => {
                const box = tab.getBoundingClientRect();
                return box.width > 0 && box.left >= room.left - 1 && box.right <= room.right + 1;
              }).length;
            }),
          ),
          (count) => count === 12,
        );

        // Under reduced motion, a tab closing leaves at once: no width is drawn twice on the way.
        // Playwright's own media emulation waits forever on Electron's pages; the DevTools protocol's does not.
        yield* Effect.promise(async () =>
          (await page.context().newCDPSession(page)).send("Emulation.setEmulatedMedia", {
            features: [{ name: "prefers-reduced-motion", value: "reduce" }],
          }),
        );
        assert.isTrue(
          yield* Effect.promise(() =>
            page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches),
          ),
        );
        // The change is told at the next frame, which lands what still moved: watched from after it.
        yield* Effect.promise(() =>
          page.evaluate(
            () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
          ),
        );
        yield* Effect.promise(() =>
          page.evaluate(() => {
            const widths = new Map<Element, Set<string>>();
            const watch = new MutationObserver((changes) => {
              for (const change of changes) {
                if (!(change.target instanceof HTMLElement)) continue;
                const seen = widths.get(change.target) ?? new Set<string>();
                seen.add(change.target.style.width);
                widths.set(change.target, seen);
              }
            });
            const list = document.querySelector('[role="tablist"]');
            if (list !== null) {
              watch.observe(list, { subtree: true, attributes: true, attributeFilter: ["style"] });
            }
            Reflect.set(window, "stripWidths", widths);
          }),
        );
        const last = tabNamed(twelve, "tab-12");
        if (last === undefined) return assert.fail("the twelfth tab is gone");
        yield* ask(page, { _tag: "close", tab: last.ref });
        yield* until(stripOf(page), (names) => names.length === 11);
        const drawnTwice = yield* Effect.promise(() =>
          page.evaluate(() => {
            const widths: unknown = Reflect.get(window, "stripWidths");
            return widths instanceof Map
              ? [...widths.values()].filter((seen) => seen instanceof Set && seen.size > 1).length
              : -1;
          }),
        );
        assert.strictEqual(drawnTwice, 0);

        // The window closing keeps its tabs, the pinned one first, for the bots that may be on them.
        yield* Effect.promise(async () =>
          (await app.browserWindow(page)).evaluate((window) => window.close()),
        );
        const kept = yield* until(state(), (now) => now.windows.every((each) => !each.open));
        assert.lengthOf(kept.tabs, 11);
        assert.strictEqual(namesOf(kept)[0], "one");
      }),
    240_000,
  );
  it.effect(
    "selects tabs with Ctrl and Shift, pins them together from the menu, and moves them together to a new window",
    () =>
      Effect.gen(function* () {
        const { page, site, until, state, open } = yield* begin("selection", "Selection Bot");
        yield* Effect.promise(() =>
          page.getByRole("tab", { name: "New tab" }).waitFor({ timeout: STEP }),
        );
        yield* Effect.promise(async () => {
          await page.keyboard.insertText(`${site}/one`);
          await page.keyboard.press("Enter");
        });
        for (const name of ["two", "three", "four"]) {
          yield* open(name);
          yield* until(state(), (now) => tabNamed(now, name) !== undefined);
        }
        yield* until(stripOf(page), (names) => names.join() === "one,two,three,four");
        const selectedNow = (now: DesktopBrowserState) =>
          (now.windows[0]?.selected ?? []).map(
            (ref) => now.tabs.find((tab) => tab.ref === ref)?.title ?? ref,
          );
        const click = (name: string, modifiers: Array<"Control" | "Shift">) =>
          Effect.promise(() =>
            page.getByRole("tab", { name }).first().click({ modifiers, timeout: STEP }),
          );

        // One alone, then three with Ctrl: both selected, three in front.
        yield* click("one", []);
        yield* click("three", ["Control"]);
        yield* until(state(), (now) => selectedNow(now).join() === "one,three");

        // Their menu pins both, first of the tabs.
        yield* Effect.promise(async () => {
          await page
            .getByRole("tab", { name: "three" })
            .first()
            .click({ button: "right", timeout: STEP });
          await page
            .getByRole("menuitem", { name: "Pin tabs", exact: true })
            .click({ timeout: STEP });
        });
        yield* until(
          state(),
          (now) =>
            namesOf(now).join() === "one,three,two,four" &&
            ["one", "three"].every((name) => tabNamed(now, name)?.pinned === true),
        );

        // Shift selects from three, the last clicked with Ctrl, to four.
        yield* click("four", ["Shift"]);
        yield* until(state(), (now) => selectedNow(now).join() === "three,two,four");

        // Their menu moves them together to a new window, leaving one.
        yield* Effect.promise(async () => {
          await page
            .getByRole("tab", { name: "two" })
            .first()
            .click({ button: "right", timeout: STEP });
          await page
            .getByRole("menuitem", { name: "Move tabs to new window", exact: true })
            .click({ timeout: STEP });
        });
        const moved = yield* until(state(), (now) => now.windows.length === 2);
        const names = (refs: ReadonlyArray<string>) =>
          refs.map((ref) => moved.tabs.find((tab) => tab.ref === ref)?.title ?? ref);
        assert.deepStrictEqual(moved.windows.map((window) => names(window.tabs)).toSorted(), [
          ["one"],
          ["three", "two", "four"],
        ]);
      }),
    240_000,
  );

  it.effect(
    "groups tabs from a tab's menu, names the group, takes tabs in and out by drag, collapses it, and puts a bot's tabs for a task in a group of their own",
    () =>
      Effect.gen(function* () {
        const { page, site, until, state, open, bot } = yield* begin("groups", "Groups Bot");
        yield* Effect.promise(() =>
          page.getByRole("tab", { name: "New tab" }).waitFor({ timeout: STEP }),
        );
        yield* Effect.promise(async () => {
          await page.keyboard.insertText(`${site}/one`);
          await page.keyboard.press("Enter");
        });
        // Each in turn: opens asked together land in the order they are ready.
        for (const name of ["two", "three", "four"]) {
          yield* open(name);
          yield* until(state(), (now) => tabNamed(now, name) !== undefined);
        }
        yield* until(state(), (now) => namesOf(now).join() === "one,two,three,four");
        yield* until(stripOf(page), (names) => names.join() === "one,two,three,four");

        // The tab's menu makes a group of it, and the group's editor opens on its name.
        // A row in a submenu is reached through the row that opens it.
        const groupFromMenu = (tab: string, ...rows: ReadonlyArray<string>) =>
          Effect.promise(async () => {
            await page
              .getByRole("tab", { name: tab })
              .first()
              .click({ button: "right", timeout: STEP });
            for (const [index, row] of rows.entries()) {
              const item = page.getByRole("menuitem", { name: row, exact: true });
              await (index < rows.length - 1
                ? item.hover({ timeout: STEP })
                : item.click({ timeout: STEP }));
            }
          });
        yield* groupFromMenu("two", "Add tab to new group");
        yield* Effect.promise(async () => {
          const name = page.getByRole("textbox", { name: "Name this group" });
          await name.waitFor({ timeout: STEP });
          await page.waitForFunction(
            () => document.activeElement?.getAttribute("placeholder") === "Name this group",
            null,
            { timeout: STEP },
          );
          await page.keyboard.insertText("Trip");
          await page.keyboard.press("Enter");
          await name.waitFor({ state: "detached", timeout: STEP });
        });
        const made = yield* until(state(), (now) => now.windows[0]?.groups[0]?.title === "Trip");
        const trip = made.windows[0]?.groups[0]?.id;
        if (trip === undefined) return assert.fail("no group was made");
        yield* groupFromMenu("three", "Add tab to group", "Trip");
        yield* until(state(), (now) => now.tabs.filter((tab) => tab.group === trip).length === 2);

        // Four, dragged between two and three, joins the group.
        const drag = (name: string, to: number) =>
          Effect.gen(function* () {
            const from = middle(yield* tabBox(page, name));
            yield* Effect.promise(async () => {
              await page.mouse.move(from.x, from.y);
              await page.mouse.down();
              await page.mouse.move(to, from.y, { steps: 16 });
              await page.mouse.up();
            });
          });
        const two = yield* tabBox(page, "two");
        yield* drag("four", two.x + two.width + 8);
        yield* until(
          state(),
          (now) =>
            namesOf(now).join() === "one,two,four,three" && tabNamed(now, "four")?.group === trip,
        );

        // Two, dragged before one, leaves it.
        const one = yield* tabBox(page, "one");
        yield* drag("two", one.x + 4);
        yield* until(
          state(),
          (now) =>
            namesOf(now).join() === "two,one,four,three" && tabNamed(now, "two")?.group === null,
        );

        // Its chip collapses it: its tabs go to no width, and the chip opens it again.
        const chip = page.getByRole("button", { name: "Trip · 2 tabs", exact: true });
        yield* Effect.promise(() => chip.click({ timeout: STEP }));
        yield* until(state(), (now) => now.windows[0]?.groups[0]?.collapsed === true);
        yield* until(widthOf(page, "three"), (width) => width < 1);
        yield* Effect.promise(() => chip.click({ timeout: STEP }));
        yield* until(widthOf(page, "three"), (width) => width > 40);

        // A bot's two tabs for one task go in one group, named for it, in the bot's color.
        const { tools, all } = yield* Server.Browser;
        for (const name of ["flights", "hotels"])
          yield* tools
            .open(Server.by(bot.id), {
              url: `${site}/${name}`,
              background: true,
              group: "Lisbon trip",
            })
            .pipe(Effect.orDie);
        const named = (now: DesktopBrowserState) =>
          now.windows
            .flatMap((window) => window.groups)
            .find((each) => each.title === "Lisbon trip");
        const group = named(yield* until(state(), (now) => named(now) !== undefined));
        assert.strictEqual(group?.color, bot.profile.avatar.color);
        yield* until(
          state(),
          (now) =>
            now.tabs.filter((tab) => tab.group !== null && tab.group === group?.id).length === 2,
        );
        // The server hears the group, name and color, so a phone lists the two tabs in it.
        const listed = Stream.runHead(all).pipe(
          Effect.map((now) => (Option.isSome(now) ? now.value.tabs : [])),
        );
        yield* until(
          listed,
          (tabs) =>
            tabs.filter(
              (tab) =>
                tab.group?.title === "Lisbon trip" && tab.group.color === bot.profile.avatar.color,
            ).length === 2,
        );
        // The bot is on the tabs it opened: its face is on their group's chip, in place of the
        // dot the person's group shows.
        const botChip = page.getByRole("button", { name: "Lisbon trip · 2 tabs" });
        yield* Effect.promise(() =>
          botChip.locator("svg.avatar").first().waitFor({ timeout: STEP }),
        );
        assert.strictEqual(yield* Effect.promise(() => chip.locator("svg.avatar").count()), 0);

        // Trip's chip, dragged before two, takes its tabs along, and the drag leaves it open.
        const tripTabs = (now: DesktopBrowserState) =>
          now.tabs.filter((tab) => tab.group === trip).map((tab) => tab.title);
        const firstWindow = (now: DesktopBrowserState) =>
          (now.windows[0]?.tabs ?? []).map(
            (ref) => now.tabs.find((tab) => tab.ref === ref)?.title ?? ref,
          );
        const chipBox = yield* Effect.promise(() => chip.boundingBox({ timeout: STEP }));
        if (chipBox === null) return assert.fail("Trip's chip is not drawn");
        const before = yield* tabBox(page, "two");
        yield* Effect.promise(async () => {
          const from = middle(chipBox);
          await page.mouse.move(from.x, from.y);
          await page.mouse.down();
          await page.mouse.move(before.x + 4, from.y, { steps: 16 });
          await page.mouse.up();
        });
        const dragged = yield* until(state(), (now) =>
          firstWindow(now).join().startsWith("four,three,two,one"),
        );
        assert.strictEqual(
          dragged.windows[0]?.groups.find((each) => each.id === trip)?.collapsed,
          false,
        );

        // Its editor moves it to a new window, whole, and the first window keeps the rest.
        yield* Effect.promise(async () => {
          await chip.click({ button: "right", timeout: STEP });
          await page.getByRole("button", { name: "Move group to new window" }).click({
            timeout: STEP,
          });
        });
        const moved = yield* until(state(), (now) => now.windows.length === 2);
        const away = moved.windows.find((window) => window.groups.some((each) => each.id === trip));
        assert.deepStrictEqual(
          away?.tabs.map((ref) => moved.tabs.find((tab) => tab.ref === ref)?.title),
          ["four", "three"],
        );
        assert.deepStrictEqual(tripTabs(moved), ["four", "three"]);
        assert.isFalse(firstWindow(moved).includes("four"));
      }),
    240_000,
  );

  it.effect(
    "opens a closed tab again with its pages, duplicates a tab with its pages, and opens a group closed whole again from the menu's History",
    () =>
      Effect.gen(function* () {
        const { page, site, until, state, open } = yield* begin("reopen", "Reopen Bot");
        yield* Effect.promise(() =>
          page.getByRole("tab", { name: "New tab" }).waitFor({ timeout: STEP }),
        );
        yield* Effect.promise(async () => {
          await page.keyboard.insertText(`${site}/a`);
          await page.keyboard.press("Enter");
        });
        const first = tabNamed(
          yield* until(state(), (now) => tabNamed(now, "a") !== undefined),
          "a",
        );
        if (first === undefined) return assert.fail("the first tab did not open");
        // The first tab goes on from a to b, so a is behind it.
        yield* ask(page, { _tag: "go", tab: first.ref, input: `${site}/b` });
        yield* until(state(), (now) => tabNamed(now, "b")?.canGoBack === true);
        for (const name of ["c", "d"]) {
          yield* open(name);
          yield* until(state(), (now) => tabNamed(now, name) !== undefined);
        }
        const opened = yield* until(state(), (now) => namesOf(now).join() === "b,c,d");
        const [, c, d] = opened.tabs;
        if (c === undefined || d === undefined) return assert.fail("c and d did not open");
        yield* ask(page, { _tag: "groupTab", tab: c.ref, group: null });
        const made = yield* until(state(), (now) => now.windows[0]?.groups.length === 1);
        const trip = made.windows[0]?.groups[0]?.id;
        if (trip === undefined) return assert.fail("no group was made");
        yield* ask(page, { _tag: "groupTab", tab: d.ref, group: trip });
        yield* ask(page, { _tag: "editGroup", group: trip, title: "Trip", color: "teal" });
        yield* until(
          state(),
          (now) =>
            now.tabs.filter((tab) => tab.group === trip).length === 2 &&
            now.windows[0]?.groups[0]?.title === "Trip",
        );

        // Closed and opened again, b comes back first, and Back goes to a.
        yield* ask(page, { _tag: "close", tab: first.ref });
        yield* until(
          state(),
          (now) => now.closed[0]?._tag === "tab" && namesOf(now).join() === "c,d",
        );
        yield* ask(page, { _tag: "reopen" });
        const back = tabNamed(
          yield* until(
            state(),
            (now) => namesOf(now).join() === "b,c,d" && now.closed.length === 0,
          ),
          "b",
        );
        if (back === undefined) return assert.fail("b did not come back");
        yield* until(
          state(),
          (now) => now.tabs.find((tab) => tab.ref === back.ref)?.canGoBack === true,
        );
        yield* ask(page, { _tag: "back", tab: back.ref });
        yield* until(
          state(),
          (now) => now.tabs.find((tab) => tab.ref === back.ref)?.url === `${site}/a`,
        );

        // Its duplicate goes forward to b and back to a, as it did.
        yield* ask(page, { _tag: "duplicate", tab: back.ref });
        const twin = (yield* until(state(), (now) => now.tabs.length === 4)).tabs.find(
          (tab) => tab.ref !== back.ref && tab.url === `${site}/a`,
        );
        if (twin === undefined) return assert.fail("the duplicate is not on a");
        yield* until(
          state(),
          (now) => now.tabs.find((tab) => tab.ref === twin.ref)?.canGoForward === true,
        );
        yield* ask(page, { _tag: "forward", tab: twin.ref });
        yield* until(
          state(),
          (now) => now.tabs.find((tab) => tab.ref === twin.ref)?.url === `${site}/b`,
        );

        // Trip, closed whole, is one thing closed, and the menu's History opens it again as a group.
        yield* ask(page, { _tag: "closeGroup", group: trip });
        yield* until(
          state(),
          (now) => now.closed[0]?._tag === "group" && now.windows[0]?.groups.length === 0,
        );
        yield* Effect.promise(async () => {
          await page.getByRole("button", { name: "Menu" }).click({ timeout: STEP });
          await page.getByRole("menuitem", { name: "History" }).first().hover({ timeout: STEP });
          await page.getByRole("menuitem", { name: /Trip/ }).click({ timeout: STEP });
        });
        const again = yield* until(
          state(),
          (now) =>
            now.windows[0]?.groups.length === 1 &&
            now.tabs.filter((tab) => tab.group === now.windows[0]?.groups[0]?.id).length === 2,
        );
        const group = again.windows[0]?.groups[0];
        assert.deepStrictEqual([group?.title, group?.color], ["Trip", "teal"]);
        assert.deepStrictEqual(
          again.tabs.filter((tab) => tab.group === group?.id).map((tab) => tab.url),
          [`${site}/c`, `${site}/d`],
        );
      }),
    240_000,
  );
});
