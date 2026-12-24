// SPDX-License-Identifier: AGPL-3.0-or-later
import { CommandId, ServerOrigin } from "@j3-bots/contracts";
import {
  BRIDGE_KEY,
  BrowserStartup,
  DesktopBrowserCommand,
  DesktopBrowserState,
} from "@j3-bots/desktop-bridge";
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

// The desktop's browser across a restart of the app: the shared tabs are
// there again, each but a pinned one with no page until it is used, under the
// refs the server knows them by, in their order, a pinned one pinned, a muted
// one muted, grouped ones in their group, named, colored and collapsed as it
// was, each with its pages to go back to, the history page as itself, and the
// server takes them back where they were, none parked; a private window's tab
// does not come back, nor a new tab that never went anywhere. Started on a new tab
// instead, the app keeps the last run's window among what was closed, and
// opening it again brings its tabs back whole, under their refs, which the
// server takes back from where they were parked. Needs the web client built
// and a display (`xvfb-run`), as the smoke does. No real site is touched.

const page = (path: string) =>
  `<!doctype html><html><head><title>Fake ${path.slice(1) || "home"}</title></head><body><h1>${path}</h1></body></html>`;

const decodeState = Schema.decodeUnknownOption(DesktopBrowserState);
const encodeCommand = Schema.encodeSync(DesktopBrowserCommand);

/** Sends `command` as the main window's page does, as its links do. */
const ask = (main: Page, command: DesktopBrowserCommand) =>
  Effect.promise(() =>
    main.evaluate(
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

/** The desktop's browser as the main window's page reads it over its bridge. */
const stateOf = (main: Page) =>
  Effect.promise(() =>
    main.evaluate((key) => {
      const bridge: unknown = Reflect.get(window, key);
      const read: unknown =
        typeof bridge === "object" && bridge !== null ? Reflect.get(bridge, "browserState") : null;
      return typeof read === "function" ? Promise.resolve(read()) : null;
    }, BRIDGE_KEY),
  ).pipe(Effect.map((raw) => Option.getOrNull(decodeState(raw))));

/** Chooses what the browser shows as the app starts, as Settings → Browser does. */
const startOn = (main: Page, startup: BrowserStartup) =>
  Effect.promise(() =>
    main.evaluate(
      ({ key, startup }) => {
        const bridge: unknown = Reflect.get(window, key);
        const set: unknown =
          typeof bridge === "object" && bridge !== null
            ? Reflect.get(bridge, "setBrowserStartup")
            : null;
        return typeof set === "function" ? Promise.resolve(set(startup)) : null;
      },
      { key: BRIDGE_KEY, startup: encodeStartup(startup) },
    ),
  );
const encodeStartup = Schema.encodeSync(BrowserStartup);

const until = <A>(read: Effect.Effect<A>, done: (value: A) => boolean) =>
  read.pipe(
    Effect.repeat({ until: done, schedule: Schedule.spaced("100 millis") }),
    Effect.timeout(STEP),
  );

it.layer(Layer.mergeAll(Server.layer(Layer.empty), NodeServices.layer), {
  excludeTestServices: true,
})("desktop app's browser across a restart", (it) => {
  it.effect(
    "opens the shared tabs again under their refs, in order, pinned and muted as they were, with their pages to go back to, the history page as itself, where the server takes them back, and not the private one or a new tab",
    () =>
      Effect.gen(function* () {
        const origin = yield* Server.origin;
        const browser = yield* Server.Browser;
        const bot = yield* (yield* Server.Bots).create({
          commandId: CommandId.make("restore-bot"),
          draft: { name: "Restore Bot", job: "" },
        });
        const { code } = yield* (yield* Server.Devices).startPairing;
        const fs = yield* FileSystem.FileSystem;
        const profile = yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-restore-" });
        const server = yield* Schema.decodeEffect(ServerOrigin)(origin.origin);
        const site = yield* fakeSite(page);
        const serverTabs = Stream.runHead(browser.all).pipe(
          Effect.map((all) => Option.match(all, { onNone: () => [], onSome: ({ tabs }) => tabs })),
        );

        // The person opens three shared tabs, and a private window on a fourth page.
        const first = yield* launch(profile, [linkTo({ _tag: "pair", server, code })]);
        const main = yield* mainWindow(first);
        yield* pairFromLink(main);
        yield* Effect.promise(() =>
          main.getByText(bot.profile.name).first().click({ timeout: STEP }),
        );
        const window = yield* openBrowser(first, main);
        yield* Effect.promise(async () => {
          const address = window.getByRole("combobox", { name: "Search or type an address" });
          await address.first().click({ timeout: STEP });
          await window.keyboard.insertText(`${site}/start`);
          await window.keyboard.press("Enter");
        });
        /** The browser's state once `count` tabs show the fake site, each opened in its turn. */
        const showing = (count: number) =>
          until(
            stateOf(main),
            (state) =>
              state !== null &&
              state.tabs.filter((tab) => tab.url.startsWith(site)).length === count,
          );
        // The first tab goes on from the start page to one, so the start page is behind it.
        const started = (yield* showing(1))?.tabs.find((tab) => tab.url === `${site}/start`);
        assert.isDefined(started);
        yield* ask(main, { _tag: "go", tab: started.ref, input: `${site}/one` });
        yield* until(
          stateOf(main),
          (state) => state?.tabs.find((tab) => tab.ref === started.ref)?.url === `${site}/one`,
        );
        for (const [index, path] of ["/two", "/three"].entries()) {
          yield* ask(main, { _tag: "open", input: `${site}${path}` });
          yield* showing(index + 2);
        }
        const opened = yield* showing(3);
        // Its window is watched for as it is asked for, so its opening is not missed.
        const [privately] = yield* Effect.all(
          [
            Effect.promise(() =>
              first.waitForEvent("window", {
                predicate: (each) =>
                  URL.parse(each.url())?.pathname === "/browser" && each !== window,
                timeout: STEP,
              }),
            ),
            ask(main, { _tag: "newWindow", kind: "private" }),
          ],
          { concurrency: "unbounded" },
        );
        yield* Effect.promise(async () => {
          const address = privately.getByRole("combobox", { name: "Search or type an address" });
          await address.first().click({ timeout: STEP });
          await privately.keyboard.insertText(`${site}/private`);
          await privately.keyboard.press("Enter");
          await privately.getByRole("tab", { name: "Fake private" }).waitFor({ timeout: STEP });
        });
        // Pinning the second puts it first.
        const two = (opened?.tabs ?? []).find((tab) => tab.url === `${site}/two`);
        assert.isDefined(two);
        yield* ask(main, { _tag: "pin", tab: two.ref, pinned: true });
        // The third is muted, and the history opens in a tab of its own.
        const three = (opened?.tabs ?? []).find((tab) => tab.url === `${site}/three`);
        assert.isDefined(three);
        yield* ask(main, { _tag: "mute", tab: three.ref, muted: true });
        // The first and the third go in a group, named, colored and collapsed.
        const one = (opened?.tabs ?? []).find((tab) => tab.url === `${site}/one`);
        assert.isDefined(one);
        yield* ask(main, { _tag: "groupTab", tab: one.ref, group: null });
        const made = yield* until(stateOf(main), (state) => state?.windows[0]?.groups.length === 1);
        const trip = made?.windows[0]?.groups[0]?.id;
        assert.isDefined(trip);
        yield* ask(main, { _tag: "groupTab", tab: three.ref, group: trip });
        yield* ask(main, { _tag: "editGroup", group: trip, title: "Trip", color: "teal" });
        yield* ask(main, { _tag: "openPage", page: "history" });
        yield* until(
          stateOf(main),
          (state) => state?.tabs.some((tab) => tab.internal === "history") === true,
        );
        yield* ask(main, { _tag: "open" });
        // With the new tab in front, the group collapses behind its chip.
        yield* until(
          stateOf(main),
          (state) => state?.tabs.find((tab) => tab.ref === state.windows[0]?.front)?.url === "",
        );
        yield* ask(main, { _tag: "editGroup", group: trip, collapsed: true });
        const before = yield* until(
          stateOf(main),
          (state) =>
            state?.tabs[0]?.pinned === true &&
            state.tabs.some((tab) => tab.muted) &&
            state.windows[0]?.groups[0]?.collapsed === true &&
            state.tabs.some((tab) => tab.url === "" && tab.internal === null),
        );
        const blank = (before?.tabs ?? []).filter(
          (tab) => !tab.private && tab.url === "" && tab.internal === null,
        );
        assert.lengthOf(blank, 1);
        const shared = (before?.tabs ?? []).filter((tab) => !tab.private && !blank.includes(tab));
        assert.deepStrictEqual(
          shared.map((tab) => [tab.url, tab.pinned, tab.muted, tab.internal, tab.group]),
          [
            [`${site}/two`, true, false, null, null],
            [`${site}/one`, false, false, null, trip],
            [`${site}/three`, false, true, null, trip],
            ["", false, false, "history", null],
          ],
        );
        assert.deepStrictEqual(before?.windows[0]?.groups, [
          { id: trip, title: "Trip", color: "teal", collapsed: true, saved: null },
        ]);
        const onSite = <T extends { readonly url: string }>(tabs: ReadonlyArray<T>) =>
          tabs.filter((tab) => tab.url.startsWith(site));
        yield* until(serverTabs, (tabs) => onSite(tabs).length === 3);
        yield* Effect.promise(() => first.close());

        // Started again, they are there as they were, and the server holds them there.
        const second = yield* launch(profile);
        const again = yield* mainWindow(second);
        const after = yield* until(
          stateOf(again),
          (state) =>
            state !== null &&
            state.tabs.length === shared.length &&
            onSite(state.tabs).length === 3,
        );
        assert.deepStrictEqual(
          (after?.tabs ?? []).map((tab) => [
            tab.ref,
            tab.url,
            tab.private,
            tab.pinned,
            tab.muted,
            tab.internal,
            tab.group,
          ]),
          shared.map((tab) => [
            tab.ref,
            tab.url,
            false,
            tab.pinned,
            tab.muted,
            tab.internal,
            tab.group,
          ]),
        );
        assert.deepStrictEqual(after?.windows[0]?.groups, before?.windows[0]?.groups);
        const held = yield* until(
          serverTabs,
          (tabs) =>
            onSite(tabs).length === 3 && onSite(tabs).every((tab) => tab.where.kind === "desktop"),
        );
        assert.deepStrictEqual(
          onSite(held)
            .map((tab) => tab.ref)
            .toSorted(),
          onSite(shared)
            .map((tab) => tab.ref)
            .toSorted(),
        );
        // The history is the person's: no bot sees a tab on a page of the app's.
        const theirs = shared.find((tab) => tab.internal === "history");
        assert.strictEqual(held.find((tab) => tab.ref === theirs?.ref)?.url, "");
        /** The tabs that have a page, in their order. */
        const awake = (state: DesktopBrowserState | null) =>
          (state?.tabs ?? []).filter((tab) => !tab.asleep).map((tab) => tab.ref);
        // The pinned one opens by itself, as its site may have something to do unseen, and it alone.
        const working = yield* until(stateOf(again), (state) => awake(state).length > 0);
        assert.deepStrictEqual(awake(working), [two.ref]);
        // The first tab has its pages: Back wakes it, and goes to the start page.
        yield* ask(again, { _tag: "back", tab: started.ref });
        const last = yield* until(
          stateOf(again),
          (state) =>
            state?.tabs.some(
              (tab) => tab.ref === started.ref && tab.url === `${site}/start` && !tab.asleep,
            ) === true,
        );
        assert.deepStrictEqual(awake(last), [two.ref, started.ref]);
      }),
    240_000,
  );

  it.effect(
    "started on a new tab, keeps the last run's window among what was closed, and opens it again whole, under the refs the server parked",
    () =>
      Effect.gen(function* () {
        const origin = yield* Server.origin;
        const browser = yield* Server.Browser;
        const bot = yield* (yield* Server.Bots).create({
          commandId: CommandId.make("startup-bot"),
          draft: { name: "Startup Bot", job: "" },
        });
        const { code } = yield* (yield* Server.Devices).startPairing;
        const fs = yield* FileSystem.FileSystem;
        const profile = yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-startup-" });
        const server = yield* Schema.decodeEffect(ServerOrigin)(origin.origin);
        const site = yield* fakeSite(page);
        const serverTabs = Stream.runHead(browser.all).pipe(
          Effect.map((all) => Option.match(all, { onNone: () => [], onSome: ({ tabs }) => tabs })),
        );
        const onSite = <T extends { readonly url: string }>(tabs: ReadonlyArray<T>) =>
          tabs.filter((tab) => tab.url.startsWith(site));

        // Two shared tabs, the first gone on from a page to another.
        const first = yield* launch(profile, [linkTo({ _tag: "pair", server, code })]);
        const main = yield* mainWindow(first);
        yield* pairFromLink(main);
        // Paired, the page has gone on to the roster.
        yield* Effect.promise(() =>
          main.getByText(bot.profile.name).first().click({ timeout: STEP }),
        );
        yield* ask(main, { _tag: "open", input: `${site}/start` });
        const started = (yield* until(
          stateOf(main),
          (state) => state?.tabs.some((tab) => tab.url === `${site}/start`) === true,
        ))?.tabs.find((tab) => tab.url === `${site}/start`);
        assert.isDefined(started);
        yield* ask(main, { _tag: "go", tab: started.ref, input: `${site}/one` });
        yield* ask(main, { _tag: "open", input: `${site}/two` });
        const before = yield* until(stateOf(main), (state) => {
          const urls = (state?.tabs ?? []).map((tab) => tab.url);
          return urls.includes(`${site}/one`) && urls.includes(`${site}/two`);
        });
        const refs = onSite(before?.tabs ?? []).map((tab) => tab.ref);
        yield* until(serverTabs, (tabs) => onSite(tabs).length === 2);
        yield* startOn(main, { _tag: "newTab" });
        yield* Effect.promise(() => first.close());

        // Started again, the browser holds none of them: the window is among what was closed,
        // and the server parks its tabs.
        const second = yield* launch(profile);
        const again = yield* mainWindow(second);
        const kept = yield* until(stateOf(again), (state) => state?.closed[0]?._tag === "window");
        assert.deepStrictEqual(onSite(kept?.tabs ?? []), []);
        const closed = kept?.closed[0];
        assert.deepStrictEqual(closed?._tag === "window" ? closed.tabs.map((tab) => tab.url) : [], [
          `${site}/one`,
          `${site}/two`,
        ]);
        yield* until(
          serverTabs,
          (tabs) =>
            onSite(tabs).length === 2 && onSite(tabs).every((tab) => tab.where.kind === "parked"),
        );

        // Opened again, its tabs come back under their refs, and the server takes them back.
        yield* ask(again, { _tag: "reopen" });
        const back = yield* until(
          stateOf(again),
          (state) => onSite(state?.tabs ?? []).length === 2,
        );
        assert.deepStrictEqual(
          onSite(back?.tabs ?? []).map((tab) => tab.ref),
          refs,
        );
        assert.lengthOf(back?.windows ?? [], 1);
        yield* until(
          serverTabs,
          (tabs) =>
            onSite(tabs).length === 2 && onSite(tabs).every((tab) => tab.where.kind === "desktop"),
        );
        yield* ask(again, { _tag: "back", tab: started.ref });
        yield* until(
          stateOf(again),
          (state) =>
            state?.tabs.some(
              (tab) => tab.ref === started.ref && tab.url === `${site}/start` && !tab.asleep,
            ) === true,
        );
      }),
    240_000,
  );
});
