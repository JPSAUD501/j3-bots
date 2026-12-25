// SPDX-License-Identifier: AGPL-3.0-or-later
import { CommandId, ServerOrigin } from "@j3-bots/contracts";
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
  bubbleOf,
  fakeSite,
  launch,
  linkTo,
  mainWindow,
  openBrowser,
  pairFromLink,
  STEP,
} from "./electron.ts";

// What the desktop app's browser keeps a page from doing to the person: a
// window no one's click led is blocked, and listed under an icon at the end
// of the address, while the one a click opens for a sign-in is a small window
// of its own, which answers the page that opened it and closes itself. Needs
// the web client built and a display (`xvfb-run`), as the smoke does. No real
// site is touched.

/** A button that fills the page's top corner, for a click there, which runs `does`. */
const button = (does: string) =>
  `<button style="position:fixed;inset:0 auto auto 0;width:200px;height:100px" onclick="${does}">Go</button>`;

const DEALS = `<!doctype html><html><head><title>Deals</title></head><body>
${button("window.open('/sign-in','signin','width=420,height=380')")}
<script>
  setTimeout(() => { document.title = open('/ad') === null ? 'Deals: no ad' : 'Deals: ad'; }, 200);
  addEventListener('message', (event) => { document.title = event.data; });
</script></body></html>`;

const SIGN_IN = `<!doctype html><html><head><title>Sign in</title></head><body>
${button("opener.postMessage('Signed in','*');window.close()")}
</body></html>`;

const serve = (path: string) =>
  path === "/ad" ? "<!doctype html><title>Ad</title>" : path === "/sign-in" ? SIGN_IN : DEALS;

/** Clicks the button of the page at `address`, as the window system gives the page a click. */
const clickIn = (app: ElectronApplication, address: string) =>
  Effect.promise(() =>
    app.evaluate(({ webContents }, address) => {
      const contents = webContents.getAllWebContents().find((each) => each.getURL() === address);
      if (contents === undefined || contents.isLoading()) return false;
      const at = { x: 50, y: 50, button: "left", clickCount: 1 } as const;
      contents.sendInputEvent({ type: "mouseDown", ...at });
      contents.sendInputEvent({ type: "mouseUp", ...at });
      return true;
    }, address),
  ).pipe(
    Effect.filterOrFail(
      (clicked) => clicked,
      () => "not yet",
    ),
    Effect.retry(Schedule.spaced("100 millis")),
    Effect.timeout(STEP),
    Effect.orDie,
  );

/** The page of the browser's window that shows `address` to read, with no tabs: a pop-up's. */
const popupWindow = (app: ElectronApplication) =>
  Effect.promise(async () => {
    for (const page of app.windows()) {
      if (page.isClosed() || URL.parse(page.url())?.pathname !== "/browser") continue;
      const tabs = await page
        .getByRole("tablist")
        .count()
        .catch(() => 1);
      if (
        tabs === 0 &&
        (await page
          .getByTitle(/\/sign-in$/)
          .count()
          .catch(() => 0)) > 0
      )
        return page;
    }
    return undefined;
  }).pipe(
    Effect.filterOrFail(
      (page): page is Page => page !== undefined,
      () => "not yet",
    ),
    Effect.retry(Schedule.spaced("200 millis")),
    Effect.timeout(STEP),
    Effect.orDie,
  );

/** The person's browser, paired with the test's server, and its window's page. */
const personBrowser = (name: string, args: ReadonlyArray<string> = []) =>
  Effect.gen(function* () {
    const origin = yield* Server.origin;
    const bot = yield* (yield* Server.Bots).create({
      commandId: CommandId.make(`${name}-bot`),
      draft: { name: "Safe Bot", job: "" },
    });
    const { code } = yield* (yield* Server.Devices).startPairing;
    const fs = yield* FileSystem.FileSystem;
    const profile = yield* fs.makeTempDirectoryScoped({ prefix: `j3-desktop-${name}-` });
    const server = yield* Schema.decodeEffect(ServerOrigin)(origin.origin);
    const app = yield* launch(profile, [...args, linkTo({ _tag: "pair", server, code })]);
    const main = yield* mainWindow(app);
    yield* pairFromLink(main);
    yield* Effect.promise(() => main.getByText(bot.profile.name).first().click({ timeout: STEP }));
    const window = yield* openBrowser(app, main);
    /** Types `address` in the bar, and sends it. */
    const go = async (address: string) => {
      await window
        .getByRole("combobox", { name: "Search or type an address" })
        .first()
        .click({ timeout: STEP });
      await window.keyboard.insertText(address);
      await window.keyboard.press("Enter");
    };
    const tab = (title: string) => window.getByRole("tab", { name: title }).first();
    return { app, window, go, tab };
  });

it.layer(Layer.mergeAll(Server.layer(Layer.empty), NodeServices.layer), {
  excludeTestServices: true,
})("the pages of the desktop app's browser, kept safe", (it) => {
  it.effect(
    "blocks a window no one's click led, opens it from the address bar, and gives a sign-in a window of its own",
    () =>
      Effect.gen(function* () {
        const site = yield* fakeSite(serve);
        const { app, window, go, tab } = yield* personBrowser("popups");
        yield* Effect.promise(async () => {
          await go(`${site}/`);
          await tab("Deals: no ad").waitFor({ timeout: STEP });
          await window.getByRole("button", { name: "Pop-ups blocked" }).click({ timeout: STEP });
        });
        const bubble = yield* bubbleOf(app, "popups");
        yield* Effect.promise(async () => {
          await bubble.getByRole("button", { name: `${site}/ad` }).click({ timeout: STEP });
          await tab("Ad").waitFor({ timeout: STEP });
          // Opened, it is no longer one to open.
          await tab("Deals: no ad").click({ timeout: STEP });
          await window
            .getByRole("button", { name: "Pop-ups blocked" })
            .waitFor({ state: "hidden", timeout: STEP });
        });

        yield* clickIn(app, `${site}/`);
        const popup = yield* popupWindow(app);
        const size = yield* Effect.promise(async () =>
          (await app.browserWindow(popup)).evaluate((own) => own.getContentSize()),
        );
        // Its page has the size it asked for, under a bar of 36 pixels.
        assert.deepStrictEqual(size, [420, 416]);
        yield* clickIn(app, `${site}/sign-in`);
        yield* Effect.promise(async () => {
          await tab("Signed in").waitFor({ timeout: STEP });
          if (!popup.isClosed()) await popup.waitForEvent("close", { timeout: STEP });
        });
      }),
    180_000,
  );
});
