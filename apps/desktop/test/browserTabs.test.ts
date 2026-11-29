// SPDX-License-Identifier: AGPL-3.0-or-later
import { CommandId, ServerOrigin } from "@j3-bots/contracts";
import {
  BRIDGE_KEY,
  DesktopBrowserCommand,
  DesktopBrowserState,
  type DesktopBrowserTab,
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
import { fakeSite, launch, linkTo, mainWindow, pairFromLink, STEP } from "./electron.ts";

// The desktop browser's tab strip, as the person uses it with the mouse and
// the keys: a tab dragged along the strip goes where it is let go, and one
// dragged out of the panel onto the browser's window goes there, in front. A
// pinned tab goes first, narrow, and Ctrl+W leaves it. A page playing sound
// shows a speaker that mutes it. Twelve tabs beside the conversation all show,
// and under reduced motion the strip jumps rather than moves. Needs the web
// client built and a display (`xvfb-run`), as the smoke does. No real site is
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

/** The names of the tabs `place` has, in order, as the browser's state holds them. */
const namesIn = (state: DesktopBrowserState, place: DesktopBrowserTab["place"]) =>
  state.tabs.filter((tab) => tab.place === place).map((tab) => tab.title);

const tabNamed = (state: DesktopBrowserState, name: string) =>
  state.tabs.find((tab) => tab.title === name);

/** The box of the strip's tab named `name`, in `page`'s CSS pixels. */
const tabBox = (page: Page, name: string) =>
  Effect.promise(async () => {
    const box = await page.getByRole("tab", { name }).first().boundingBox({ timeout: STEP });
    if (box === null) throw new Error(`the tab ${name} is not drawn`);
    return box;
  });

const middle = (box: { x: number; y: number; width: number; height: number }) => ({
  x: box.x + box.width / 2,
  y: box.y + box.height / 2,
});

/** The browser's own window's page, once it has one. */
const browserWindowOf = (app: ElectronApplication) =>
  Effect.sync(() =>
    app.windows().find((page) => URL.parse(page.url())?.pathname === "/browser"),
  ).pipe(
    Effect.filterOrFail(
      (page): page is Page => page !== undefined,
      () => "not yet",
    ),
    Effect.retry(Schedule.spaced("100 millis")),
    Effect.timeout(STEP),
    Effect.orDie,
  );

/** The content box of the window `page` is in, on the screen. */
const contentOf = (app: ElectronApplication, page: Page) =>
  Effect.promise(async () =>
    (await app.browserWindow(page)).evaluate((window) => window.getContentBounds()),
  );

it.layer(Layer.mergeAll(Server.layer(Layer.empty), NodeServices.layer), {
  excludeTestServices: true,
})("desktop browser's tab strip", (it) => {
  it.effect(
    "reorders by drag, moves a tab to the window by drag, pins, mutes, fits twelve tabs, and keeps still under reduced motion",
    () =>
      Effect.gen(function* () {
        const origin = yield* Server.origin;
        const bot = yield* (yield* Server.Bots).create({
          commandId: CommandId.make("tabs-bot"),
          draft: { name: "Tabs Bot", job: "" },
        });
        const { code } = yield* (yield* Server.Devices).startPairing;
        const fs = yield* FileSystem.FileSystem;
        const profile = yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-tabs-" });
        const server = yield* Schema.decodeEffect(ServerOrigin)(origin.origin);
        const site = yield* fakeSite(SITE_PAGE);

        const app = yield* launch(profile, [linkTo({ _tag: "pair", server, code })]);
        const page = yield* mainWindow(app);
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
        const state = () => stateOf(page);
        const open = (name: string) =>
          ask(page, { _tag: "open", input: `${site}/${name}`, private: false, place: "panel" });

        yield* pairFromLink(page);
        // Wide enough for the browser beside the conversation, about 700 pixels of it once the
        // roster folds to its rail for it.
        yield* Effect.promise(async () =>
          (await app.browserWindow(page)).evaluate((window) =>
            window.setBounds({ x: 0, y: 0, width: 1220, height: 900 }),
          ),
        );
        yield* Effect.promise(async () => {
          await page.getByText(bot.profile.name).first().click({ timeout: STEP });
          await page.getByRole("button", { name: "Open browser" }).click({ timeout: STEP });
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
        yield* until(state(), (now) => namesIn(now, "panel").join() === "one");
        yield* open("two");
        yield* until(state(), (now) => tabNamed(now, "two") !== undefined);
        yield* open("three");
        yield* until(state(), (now) => namesIn(now, "panel").join() === "one,two,three");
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
        yield* until(state(), (now) => namesIn(now, "panel").join() === "two,three,one");
        yield* until(stripOf(page), (names) => names.join() === "two,three,one");

        // Pinned, it goes first and narrow, and Ctrl+W leaves it: the next press closes another.
        const one = tabNamed(yield* state(), "one");
        if (one === undefined) return assert.fail("the tab one is gone");
        yield* ask(page, { _tag: "pin", tab: one.ref, pinned: true });
        yield* until(state(), (now) => namesIn(now, "panel").join() === "one,two,three");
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
        yield* until(state(), (now) => namesIn(now, "panel").join() === "one,two");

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

        // The sounding tab to the browser's window, set to the main window's right.
        yield* Effect.promise(() =>
          page.getByRole("button", { name: "Open in a window" }).click({ timeout: STEP }),
        );
        const popOut = yield* browserWindowOf(app);
        // Shut before the app closes, a failure on the way included, as the checks end on one window.
        yield* Effect.addFinalizer(() =>
          Effect.promise(() =>
            popOut.isClosed()
              ? Promise.resolve()
              : app
                  .browserWindow(popOut)
                  .then((window) => window.evaluate((each) => each.close()))
                  .catch(() => undefined),
          ),
        );
        yield* Effect.promise(async () =>
          (await app.browserWindow(popOut)).evaluate((window) =>
            window.setBounds({ x: 1500, y: 0, width: 900, height: 700 }),
          ),
        );
        yield* until(stripOf(popOut), (names) => names.join() === "sound");

        // A tab dragged out of the panel and let go at the start of the window's strip goes there, in front.
        const sound = yield* until(tabBox(popOut, "sound"), (box) => box.x >= 0);
        const mainContent = yield* contentOf(app, page);
        const windowContent = yield* contentOf(app, popOut);
        const target = {
          x: windowContent.x + sound.x + 8 - mainContent.x,
          y: windowContent.y + middle(sound).y - mainContent.y,
        };
        const two = yield* tabBox(page, "two");
        yield* Effect.promise(async () => {
          const from = middle(two);
          await page.mouse.move(from.x, from.y);
          await page.mouse.down();
          await page.mouse.move(from.x, from.y + 80, { steps: 8 });
          await page.mouse.move(target.x, target.y, { steps: 20 });
        });
        // The window's strip opens room for it before it is let go.
        yield* until(tabBox(popOut, "sound"), (box) => box.x > sound.x + 20);
        yield* Effect.promise(() => page.mouse.up());
        const moved = yield* until(state(), (now) => namesIn(now, "window").join() === "two,sound");
        assert.strictEqual(moved.front.window, tabNamed(moved, "two")?.ref);
        assert.deepStrictEqual(namesIn(moved, "panel"), ["one"]);
        yield* until(stripOf(popOut), (names) => names.join() === "two,sound");

        // Twelve tabs beside the conversation: every one in the strip, with no list to open.
        for (let index = 2; index <= 12; index += 1) yield* open(`tab-${index}`);
        yield* until(state(), (now) => namesIn(now, "panel").length === 12);
        const strip = yield* Effect.promise(() =>
          page.getByRole("tablist").first().boundingBox({ timeout: STEP }),
        );
        if (strip === null) return assert.fail("the strip is not drawn");
        assert.isAtMost(strip.width, 720);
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
        const last = tabNamed(yield* state(), "tab-12");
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

        // The window closing brings its tabs beside the conversation, after the pinned one.
        yield* Effect.promise(async () =>
          (await app.browserWindow(popOut)).evaluate((window) => window.close()),
        );
        const back = yield* until(
          state(),
          (now) => !now.windowOpen && namesIn(now, "panel").length === 13,
        );
        assert.strictEqual(namesIn(back, "panel")[0], "one");
      }),
    240_000,
  );
});
