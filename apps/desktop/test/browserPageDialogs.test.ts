// SPDX-License-Identifier: AGPL-3.0-or-later
import { CommandId, ServerOrigin } from "@j3-bots/contracts";
import { BRIDGE_KEY, DesktopBrowserCommand, DesktopBrowserState } from "@j3-bots/desktop-bridge";
import * as Server from "@j3-bots/server/testing";
import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import type { ElectronApplication, Page } from "playwright-core";
import {
  fakeSite,
  launch,
  linkTo,
  mainWindow,
  openBrowser,
  pairFromLink,
  pressInPage,
  STEP,
} from "./electron.ts";

// What a page of the desktop browser has the person answer: whether to leave
// it with work not saved, as its tab closes, its window does, or it goes
// elsewhere, and its alert and confirm. A bot on the tab answers the same.
// Needs the web client built and a display (`xvfb-run`), as the smoke does.
// No real site is touched: every page is the fake site's, titled by its path.

/** A page that objects to being left, whatever was done in it, with a field to type in. */
const SITE_PAGE = `<!doctype html><html><head><script>
document.title = location.pathname.slice(1);
if (location.pathname !== "/next") {
  addEventListener("beforeunload", (event) => event.preventDefault());
}
</script></head><body style="margin:0">
<input id="note" style="position:absolute;left:0;top:0;width:300px;height:60px">
</body></html>`;

const encodeCommand = Schema.encodeSync(DesktopBrowserCommand);
const decodeState = Schema.decodeUnknownEffect(DesktopBrowserState);

const stateOf = (page: Page) =>
  Effect.promise(() =>
    page.evaluate((key) => {
      const bridge: unknown = Reflect.get(window, key);
      const read: unknown =
        typeof bridge === "object" && bridge !== null ? Reflect.get(bridge, "browserState") : null;
      return typeof read === "function" ? Promise.resolve(read()) : null;
    }, BRIDGE_KEY),
  ).pipe(Effect.flatMap(decodeState), Effect.orDie);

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

/** Runs `code` in the page at `url`, without waiting for it: a page held by a dialog answers nothing. */
const startInPage = (app: ElectronApplication, url: string, code: string) =>
  Effect.promise(() =>
    app.evaluate(
      ({ webContents }, { url, code }) => {
        const page = webContents.getAllWebContents().find((each) => each.getURL() === url);
        void page?.executeJavaScript(code).catch(() => undefined);
      },
      { url, code },
    ),
  );

const inPage = (app: ElectronApplication, url: string, code: string) =>
  Effect.promise(() =>
    app.evaluate(
      ({ webContents }, { url, code }) => {
        const page = webContents.getAllWebContents().find((each) => each.getURL() === url);
        return page === undefined ? "" : page.executeJavaScript(code).then(String);
      },
      { url, code },
    ),
  );

/** The title of the page at `url`, as the browser last heard it: one that hangs answers no script. */
const titleOf = (app: ElectronApplication, url: string) =>
  Effect.promise(() =>
    app.evaluate(
      ({ webContents }, url) =>
        webContents
          .getAllWebContents()
          .find((each) => each.getURL() === url)
          ?.getTitle() ?? "",
      url,
    ),
  );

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
    Effect.catch(() => Effect.die(`Still ${JSON.stringify(last)} after ${STEP} ms`)),
  );
};

/** Types `text` in the field of the page at `url`, as the person's own mouse and keys do. */
const write = (app: ElectronApplication, url: string, text: string) =>
  until(
    Effect.promise(() =>
      app.evaluate(
        async ({ webContents }, { url, text }) => {
          const page = webContents.getAllWebContents().find((each) => each.getURL() === url);
          if (page === undefined) return "";
          page.focus();
          const at = { x: 20, y: 20, button: "left", clickCount: 1 } as const;
          page.sendInputEvent({ type: "mouseDown", ...at });
          page.sendInputEvent({ type: "mouseUp", ...at });
          await page.executeJavaScript("note.value = ''");
          for (const keyCode of text) page.sendInputEvent({ type: "char", keyCode });
          return String(await page.executeJavaScript("note.value"));
        },
        { url, text },
      ),
    ),
    (written) => written === text,
  );

const written = (app: ElectronApplication, url: string) => inPage(app, url, "note.value");

/** The app, paired with the test's server, its browser's window open, and the fake site. */
const begin = (name: string) =>
  Effect.gen(function* () {
    const origin = yield* Server.origin;
    const bot = yield* (yield* Server.Bots).create({
      commandId: CommandId.make(`${name}-bot`),
      draft: { name: `Bot ${name}`, job: "" },
    });
    const { code } = yield* (yield* Server.Devices).startPairing;
    const fs = yield* FileSystem.FileSystem;
    const profile = yield* fs.makeTempDirectoryScoped({ prefix: `j3-desktop-${name}-` });
    const server = yield* Schema.decodeEffect(ServerOrigin)(origin.origin);
    const site = yield* fakeSite((path) =>
      path === "/late" ? { type: "text/html", body: SITE_PAGE, after: 2_000 } : SITE_PAGE,
    );
    const app = yield* launch(profile, [linkTo({ _tag: "pair", server, code })]);
    // Playwright answers a page's dialog by itself unless someone listens for it.
    app.context().on("dialog", () => undefined);
    const main = yield* mainWindow(app);
    yield* pairFromLink(main);
    yield* Effect.promise(() => main.getByText(bot.profile.name).first().click({ timeout: STEP }));
    const page = yield* openBrowser(app, main);
    const state = stateOf(main);
    /** Opens the site's page `name`, in front, and answers its tab once it shows. */
    const open = (name: string) =>
      Effect.gen(function* () {
        yield* ask(page, { _tag: "open", input: `${site}/${name}` });
        const now = yield* until(state, ({ tabs }) =>
          tabs.some((tab) => tab.title === name && !tab.loading),
        );
        const tab = now.tabs.find((each) => each.title === name);
        return tab === undefined ? yield* Effect.die(`no tab ${name}`) : tab.ref;
      });
    const titles = Effect.map(state, ({ tabs }) => tabs.map((tab) => tab.title));
    return { app, page, site, state, open, titles, bot };
  });

/** Closes `page`'s window, as its × does. */
const closeWindow = (app: ElectronApplication, page: Page) =>
  Effect.promise(async () =>
    (await app.browserWindow(page)).evaluate((closing) => closing.close()),
  );

const closed = (page: Page) =>
  until(
    Effect.sync(() => page.isClosed()),
    (now) => now,
  );

/** The page of the browser's window that opens as `opens` runs. */
const opening = <E, R>(app: ElectronApplication, opens: Effect.Effect<unknown, E, R>) =>
  Effect.gen(function* () {
    const window = app.waitForEvent("window", {
      predicate: (each) => URL.parse(each.url())?.pathname === "/browser",
      timeout: STEP,
    });
    yield* opens;
    return yield* Effect.promise(() => window);
  });

/** Presses the button `answer` of the dialog `title` in `page`, once it shows, and waits for it to go. */
const answer = (page: Page, title: string, answer: string) =>
  Effect.promise(async () => {
    const dialog = page.getByRole("alertdialog", { name: title, exact: true });
    await dialog.getByRole("button", { name: answer, exact: true }).click({ timeout: STEP });
    await dialog.waitFor({ state: "detached", timeout: STEP });
  });

/** Has the page be left, which closes the window `page` is before it acknowledges the click. */
const leaveClosing = (page: Page) =>
  Effect.promise(async () => {
    const leave = page
      .getByRole("alertdialog", { name: "Leave site?", exact: true })
      .getByRole("button", { name: "Leave", exact: true });
    await leave.waitFor({ timeout: STEP });
    await leave.click({ timeout: STEP, noWaitAfter: true }).catch(() => undefined);
  });

/**
 * Has the window's page `id` crash, and again soon after it came back, and the person choose
 * "Close window" as they are asked. Playwright answers no more for a page that crashed once,
 * so such a window is reached through the main process.
 */
const crashAndClose = (app: ElectronApplication, id: number) =>
  Effect.promise(() =>
    app.evaluate(async ({ dialog, webContents }, id) => {
      const page = webContents.fromId(id);
      if (page === undefined) throw new Error("The window is gone.");
      const back = new Promise<void>((resolve) => page.once("did-finish-load", () => resolve()));
      page.forcefullyCrashRenderer();
      await back;
      const asked = new Promise<void>((resolve) => {
        Object.assign(dialog, {
          showMessageBox: (_window: unknown, { buttons }: { buttons: ReadonlyArray<string> }) => {
            resolve();
            const response = buttons.indexOf("Close window");
            return Promise.resolve({ response, checkboxChecked: false });
          },
        });
      });
      page.forcefullyCrashRenderer();
      await asked;
    }, id),
  ).pipe(Effect.timeout(STEP));

/** Presses the button `answer` of the dialog `title` in the window's page `id`, once it shows. */
const answerCrashed = (app: ElectronApplication, id: number, title: string, answer: string) =>
  until(
    Effect.promise(() =>
      app.evaluate(
        ({ webContents }, { id, press }) => {
          const page = webContents.fromId(id);
          if (page === undefined || page.isCrashed() || page.isLoading()) return false;
          return page.executeJavaScript(press).then(Boolean);
        },
        {
          id,
          press: `(() => {
            const dialog = [...document.querySelectorAll('[role="alertdialog"]')]
              .find((each) => each.textContent.includes(${JSON.stringify(title)}));
            const button = [...(dialog?.querySelectorAll("button") ?? [])]
              .find((each) => each.textContent === ${JSON.stringify(answer)});
            // Pressed once this has answered: the window may close at that.
            setTimeout(() => button?.click());
            return button !== undefined;
          })()`,
        },
      ),
    ),
    (pressed) => pressed,
  );

it.layer(Layer.mergeAll(Server.layer(Layer.empty), NodeServices.layer), {
  excludeTestServices: true,
})("what a page of the desktop browser asks", (it) => {
  it.effect(
    "asks before a page with something written in it is closed, reloaded or left, or the app quits, and never holds a tab no one used or one that hangs",
    () =>
      Effect.gen(function* () {
        const { app, page, site, state, open, titles } = yield* begin("leaving");
        const draft = `${site}/draft`;
        yield* open("next");

        // Its page objects, but no one used it: it closes as any other.
        yield* open("draft");
        yield* pressInPage(app, draft, "w");
        yield* until(titles, (now) => !now.includes("draft"));

        // Something written in it: the person is asked, and staying keeps it.
        const tab = yield* open("draft");
        yield* write(app, draft, "bread");
        yield* pressInPage(app, draft, "w");
        yield* answer(page, "Leave site?", "Cancel");
        assert.strictEqual(yield* written(app, draft), "bread");

        // Reloaded: asked too, and it goes on once the person says so.
        yield* ask(page, { _tag: "reload", tab });
        yield* answer(page, "Reload site?", "Cancel");
        assert.strictEqual(yield* written(app, draft), "bread");
        yield* ask(page, { _tag: "reload", tab });
        yield* answer(page, "Reload site?", "Reload");
        yield* until(written(app, draft), (now) => now === "");

        // The page's own link, and an address the person types.
        yield* write(app, draft, "cake");
        yield* startInPage(app, draft, "location.href = '/next?link'");
        yield* answer(page, "Leave site?", "Cancel");
        assert.strictEqual(yield* written(app, draft), "cake");
        yield* startInPage(app, draft, "location.href = '/next?link'");
        yield* answer(page, "Leave site?", "Leave");
        const at = (url: string) =>
          until(state, ({ tabs }) => tabs.some((each) => each.ref === tab && each.url === url));
        yield* at(`${site}/next?link`);
        yield* ask(page, { _tag: "back", tab });
        yield* at(draft);
        yield* write(app, draft, "pie");
        yield* ask(page, { _tag: "go", tab, input: `${site}/next?typed` });
        yield* answer(page, "Leave site?", "Leave");
        yield* at(`${site}/next?typed`);

        // Back to it, and forward again out of it.
        yield* ask(page, { _tag: "back", tab });
        yield* at(draft);
        yield* write(app, draft, "tart");
        yield* ask(page, { _tag: "forward", tab });
        yield* answer(page, "Leave site?", "Leave");
        yield* at(`${site}/next?typed`);

        // Closed with others: the one the person stays on is kept, and the rest go.
        yield* open("first");
        yield* write(app, `${site}/first`, "one");
        const kept = yield* open("second");
        yield* ask(page, { _tag: "closeOthers", tab: kept });
        yield* answer(page, "Leave site?", "Cancel");
        yield* until(titles, (now) => now.join() === "first,second");

        // A page that hangs says nothing: its tab closes all the same. It names itself in the task
        // that never ends, so its check cannot run before that.
        const stuck = yield* open("stuck");
        const stuckAt = `${site}/stuck`;
        yield* write(app, stuckAt, "x");
        yield* startInPage(
          app,
          stuckAt,
          `setTimeout(() => { document.title = "hangs"; for (;;); }, 0)`,
        );
        yield* until(titleOf(app, stuckAt), (now) => now === "hangs");
        yield* ask(page, { _tag: "close", tab: stuck });
        yield* until(titles, (now) => now.join() === "first,second");

        // Quit, as the menu's row: the app stays while the person stays, and goes once they leave.
        const quit = Effect.promise(() =>
          app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById("quit")?.click()),
        );
        yield* quit;
        yield* answer(page, "Leave site?", "Cancel");
        assert.strictEqual(yield* written(app, `${site}/first`), "one");

        // The window that asks put away: the person stays, and the quit is over.
        yield* quit;
        yield* Effect.promise(() =>
          page.getByRole("alertdialog", { name: "Leave site?" }).waitFor({ timeout: STEP }),
        );
        yield* closeWindow(app, page);
        yield* closed(page);
        yield* until(state, ({ tabs }) => tabs.every((each) => each.dialog === null));
        assert.strictEqual(yield* written(app, `${site}/first`), "one");
        const asking = yield* opening(app, quit);
        const ended = app.waitForEvent("close", { timeout: STEP });
        yield* leaveClosing(asking);
        yield* Effect.promise(() => ended);
      }),
    { timeout: 300_000 },
  );

  it.effect(
    "closes with its last window once the person leaves a page of a window put away",
    () =>
      Effect.gen(function* () {
        const { app, page, site, open } = yield* begin("last");
        yield* open("draft");
        yield* write(app, `${site}/draft`, "bread");
        const main = yield* mainWindow(app);
        // While bots may use this computer, the app stays in the tray instead.
        yield* Effect.promise(() =>
          main.evaluate((key) => {
            const bridge: unknown = Reflect.get(window, key);
            const set: unknown =
              typeof bridge === "object" && bridge !== null
                ? Reflect.get(bridge, "setComputerLink")
                : null;
            return typeof set === "function" ? Promise.resolve(set(false)).then(() => true) : false;
          }, BRIDGE_KEY),
        );
        const second = yield* opening(app, ask(main, { _tag: "newWindow", kind: "shared" }));
        yield* closeWindow(app, main);
        yield* closeWindow(app, page);
        yield* closed(page);
        const asking = yield* opening(app, closeWindow(app, second));
        const ended = app.waitForEvent("close", { timeout: STEP });
        yield* leaveClosing(asking);
        yield* Effect.promise(() => ended);
      }),
    { timeout: 180_000 },
  );

  it.effect(
    "keeps a private window open while the person stays on one of its pages, and asks though the window's own page crashed",
    () =>
      Effect.gen(function* () {
        const { app, page, site } = yield* begin("private");
        const secret = `${site}/secret`;
        const window = yield* Effect.promise(async () => {
          const opened = app.waitForEvent("window", {
            predicate: (each) => URL.parse(each.url())?.pathname === "/browser" && each !== page,
            timeout: STEP,
          });
          await page.getByRole("combobox", { name: "Search or type an address" }).first().click();
          await page.keyboard.press("Control+Shift+N");
          const window = await opened;
          const address = window.getByRole("combobox", { name: "Search or type an address" });
          await address.first().click({ timeout: STEP });
          await window.keyboard.insertText(secret);
          await window.keyboard.press("Enter");
          await window.getByRole("tab", { name: "secret" }).waitFor({ timeout: STEP });
          return window;
        });
        yield* write(app, secret, "plan");
        yield* closeWindow(app, window);
        yield* answer(window, "Leave site?", "Cancel");
        assert.isFalse(window.isClosed());
        assert.strictEqual(yield* written(app, secret), "plan");

        // The window's own page draws the question: it is back for that when it crashed for good.
        const id = yield* Effect.promise(async () =>
          (await app.browserWindow(window)).evaluate((shown) => shown.webContents.id),
        );
        yield* crashAndClose(app, id);
        yield* answerCrashed(app, id, "Leave site?", "Leave");
        yield* until(
          Effect.promise(() =>
            app.evaluate(({ webContents }, id) => webContents.fromId(id) === undefined, id),
          ),
          (gone) => gone,
        );
      }),
    { timeout: 180_000 },
  );

  it.effect(
    "shows a page's alert and confirm over that page alone, naming the site, and lets a bot answer what its tab asks",
    () =>
      Effect.gen(function* () {
        const { app, page, site, state, open, titles, bot } = yield* begin("dialogs");
        const { tools } = yield* Server.Browser;
        const { host } = new URL(site);
        const says = page.getByRole("alertdialog", { name: `${host} says`, exact: true });
        yield* open("next");
        yield* open("shop");
        const shop = `${site}/shop`;

        yield* startInPage(app, shop, "document.title = String(confirm('Buy it?'))");
        yield* Effect.promise(() => says.getByText("Buy it?").waitFor({ timeout: STEP }));
        // Another tab is still in reach, and the question waits in its own.
        yield* Effect.promise(async () => {
          await page.getByRole("tab", { name: "next" }).click({ timeout: STEP });
          await says.waitFor({ state: "detached", timeout: STEP });
          await page.getByRole("tab", { name: "shop" }).click({ timeout: STEP });
          await says.waitFor({ timeout: STEP });
          // The keys start on OK.
          await page.waitForFunction(() => document.activeElement?.textContent === "OK", null, {
            timeout: STEP,
          });
          await page.keyboard.press("Enter");
        });
        yield* until(titles, (now) => now.includes("true"));
        yield* startInPage(app, shop, "document.title = String(confirm('Sure?'))");
        yield* Effect.promise(async () => {
          await says.getByText("Sure?").waitFor({ timeout: STEP });
          await page.keyboard.press("Escape");
        });
        yield* until(titles, (now) => now.includes("false"));

        // One left unanswered goes with its page, to where the person goes next.
        const shown = (yield* state).tabs.find((each) => each.url === shop);
        if (shown === undefined) return assert.fail("the tab is gone already");
        yield* startInPage(app, shop, "alert('Wait')");
        yield* Effect.promise(() => says.getByText("Wait").waitFor({ timeout: STEP }));
        yield* ask(page, { _tag: "go", tab: shown.ref, input: `${site}/next?away` });
        yield* until(state, ({ tabs }) =>
          tabs.some((each) => each.ref === shown.ref && each.url === `${site}/next?away`),
        );
        yield* Effect.promise(() => says.waitFor({ state: "detached", timeout: STEP }));

        // A tab a bot opened and wrote in: the page's check comes to the bot as its dialog, and
        // to the person's window as the question, whoever answers first.
        const { tab } = yield* tools
          .open(Server.by(bot.id), { url: `${site}/order` })
          .pipe(Effect.orDie);
        yield* tools.act(Server.by(bot.id), tab, {
          action: "type",
          locator: "#note",
          text: "two loaves",
        });
        const objected = yield* tools.navigate(Server.by(bot.id), { tab, url: `${site}/next?bot` });
        assert.strictEqual(objected.dialog?.kind, "beforeunload");
        assert.strictEqual(objected.url, `${site}/order`);
        yield* until(state, ({ tabs }) =>
          tabs.some((each) => each.ref === tab && each.dialog?.kind === "leave"),
        );
        yield* tools.dialog(Server.by(bot.id), { tab, accept: false });
        assert.strictEqual(yield* written(app, `${site}/order`), "two loaves");
        yield* tools.navigate(Server.by(bot.id), { tab, url: `${site}/next?bot` });
        yield* tools.dialog(Server.by(bot.id), { tab, accept: true });
        yield* until(state, ({ tabs }) =>
          tabs.some(
            (each) => each.ref === tab && each.url === `${site}/next?bot` && each.dialog === null,
          ),
        );

        // Its alert, answered by the bot, leaves the person's window too.
        yield* startInPage(app, `${site}/next?bot`, "alert('Done')");
        yield* until(state, ({ tabs }) =>
          tabs.some((each) => each.ref === tab && each.dialog?.message === "Done"),
        );
        yield* tools
          .dialog(Server.by(bot.id), { tab, accept: true })
          .pipe(Effect.retry(Schedule.spaced("100 millis")), Effect.timeout(STEP));
        yield* until(state, ({ tabs }) =>
          tabs.some((each) => each.ref === tab && each.dialog === null),
        );

        // One no one is shown, as its page is on its way out, does not end where the bot goes.
        yield* startInPage(app, `${site}/next?bot`, "setTimeout(() => alert('Late'), 500)");
        const late = yield* tools.navigate(Server.by(bot.id), { tab, url: `${site}/late` });
        assert.strictEqual(late.url, `${site}/late`);
        assert.isNull(late.dialog ?? null);

        // A bot closing its tab is asked nothing.
        yield* tools.navigate(Server.by(bot.id), { tab, url: `${site}/order` });
        yield* tools.act(Server.by(bot.id), tab, {
          action: "type",
          locator: "#note",
          text: "three",
        });
        yield* tools.close(Server.by(bot.id), { tab });
        yield* until(state, ({ tabs }) => tabs.every((each) => each.ref !== tab));
      }),
    { timeout: 180_000 },
  );
});
