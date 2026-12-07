// SPDX-License-Identifier: AGPL-3.0-or-later
import { CommandId, ServerOrigin } from "@j3-bots/contracts";
import * as Server from "@j3-bots/server/testing";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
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

// A site installed as an app (decision 0175), as the person meets it. On a
// page with a web app manifest, the install button at the end of the address
// asks for the app's name, then the page goes on in the app's own window,
// under its title bar, and the system lists the app (a desktop entry in the
// user's applications); the browser's window, left with no tab, closes, as
// Chrome's does. The app's shortcut opens another window of it in the
// running app. "Open in J3 Browser" takes the page back to a tab; the Apps
// page uninstalls it, and its entry goes. Needs the web client built and a
// display (`xvfb-run`), as the smoke does. No real site is touched.

const ICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#336699"/></svg>`;
const MANIFEST = JSON.stringify({
  name: "Harbor Notes",
  start_url: "/",
  scope: "/",
  display: "standalone",
  theme_color: "#336699",
  icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml" }],
});
const PAGE = `<!doctype html><html><head><title>Harbor Notes</title>
<link rel="manifest" href="/m.webmanifest"></head><body><h1>Notes</h1></body></html>`;

const serve = (path: string) =>
  path === "/m.webmanifest"
    ? { type: "application/manifest+json", body: MANIFEST }
    : path === "/icon.svg"
      ? { type: "image/svg+xml", body: ICON }
      : PAGE;

/** The pages of the browser's open windows, the browser's and the apps'. */
const browserPages = (app: ElectronApplication) =>
  app
    .windows()
    .filter((page) => !page.isClosed() && URL.parse(page.url())?.pathname === "/browser");

/** How many of `page` match `role` named `name`: none in a page that closed meanwhile. */
const countIn = (page: Page, role: "button" | "combobox", name: string) =>
  page
    .getByRole(role, { name })
    .count()
    .catch(() => 0);

/** The page of an app's window: one with the app's menu in its title bar. */
const appWindow = (app: ElectronApplication) =>
  Effect.promise(async () => {
    for (const page of browserPages(app)) {
      if ((await countIn(page, "button", "App menu")) > 0) return page;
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

/** The page of a window of the browser: one with the address bar. */
const browserWindow = (app: ElectronApplication) =>
  Effect.promise(async () => {
    for (const page of browserPages(app)) {
      if ((await countIn(page, "combobox", "Search or type an address")) > 0) return page;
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

/** How many windows of an app are open. */
const appWindows = (app: ElectronApplication) =>
  Effect.promise(async () => {
    let count = 0;
    for (const page of browserPages(app)) {
      if ((await countIn(page, "button", "App menu")) > 0) count += 1;
    }
    return count;
  });

it.layer(Layer.mergeAll(Server.layer(Layer.empty), NodeServices.layer), {
  excludeTestServices: true,
})("a site installed as an app in the desktop app's browser", (it) => {
  it.effect(
    "installs it into a window of its own, lists it in the system, opens it again, and uninstalls it",
    () =>
      Effect.gen(function* () {
        const origin = yield* Server.origin;
        const bot = yield* (yield* Server.Bots).create({
          commandId: CommandId.make("apps-bot"),
          draft: { name: "Apps Bot", job: "" },
        });
        const { code } = yield* (yield* Server.Devices).startPairing;
        const fs = yield* FileSystem.FileSystem;
        const profile = yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-apps-" });
        const server = yield* Schema.decodeEffect(ServerOrigin)(origin.origin);
        const site = yield* fakeSite(serve);
        const applications = `${profile}/data/applications`;

        const app = yield* launch(profile, [linkTo({ _tag: "pair", server, code })]);
        const main = yield* mainWindow(app);
        yield* pairFromLink(main);
        yield* Effect.promise(() =>
          main.getByText(bot.profile.name).first().click({ timeout: STEP }),
        );
        const browser = yield* openBrowser(app, main);
        yield* Effect.promise(async () => {
          await browser
            .getByRole("combobox", { name: "Search or type an address" })
            .first()
            .click({ timeout: STEP });
          await browser.keyboard.insertText(`${site}/`);
          await browser.keyboard.press("Enter");
          await browser
            .getByRole("tab", { name: "Harbor Notes" })
            .first()
            .waitFor({ timeout: STEP });
        });

        // The install button at the end of the address, once the page's manifest is read.
        yield* Effect.promise(async () => {
          await browser
            .getByRole("button", { name: "Install page as app…" })
            .click({ timeout: STEP });
          const name = browser.getByRole("textbox", { name: "App name" });
          await name.waitFor({ timeout: STEP });
          assert.strictEqual(await name.inputValue(), "Harbor Notes");
          await name.fill("Harbor");
          await browser.getByRole("button", { name: "Install", exact: true }).click();
        });

        // The page goes on in the app's window, which has no tab strip, named in its title bar.
        const inApp = yield* appWindow(app);
        yield* Effect.promise(() =>
          inApp.getByText("Harbor Notes").first().waitFor({ timeout: STEP }),
        );
        assert.strictEqual(yield* Effect.promise(() => inApp.getByRole("tab").count()), 0);

        // The system lists it: a desktop entry under its name, which opens it with the switch.
        const entryFile = yield* fs.readDirectory(applications).pipe(
          Effect.map((files) => Option.fromNullishOr(files.find((file) => file.includes("-app-")))),
          Effect.flatMap(Effect.fromOption),
          Effect.retry(Schedule.spaced("200 millis")),
          Effect.timeout(STEP),
          Effect.orDie,
        );
        const entry = yield* fs.readFileString(`${applications}/${entryFile}`);
        assert.include(entry, "Name=Harbor\n");
        const launched = /--browser-app=([0-9a-f]{32})/.exec(entry)?.[1];
        assert.isDefined(launched);

        // Its shortcut, handed to the running app, opens another window of it.
        yield* Effect.promise(() =>
          app.evaluate(({ app: electron }, id) => {
            electron.emit("second-instance", {}, ["j3-bots", `--browser-app=${id}`], "");
          }, launched ?? ""),
        );
        yield* appWindows(app).pipe(
          Effect.repeat({ until: (count) => count === 2, schedule: Schedule.spaced("200 millis") }),
          Effect.timeout(STEP),
        );

        // Open in J3 Browser: the page is a tab again, in a window of the browser, and its
        // app's window is gone.
        yield* Effect.promise(async () => {
          await inApp.getByRole("button", { name: "App menu" }).click({ timeout: STEP });
          await inApp
            .getByRole("menuitem", { name: "Open in J3 Browser" })
            .click({ timeout: STEP });
        });
        const back = yield* browserWindow(app);
        yield* Effect.promise(() =>
          back.getByRole("tab", { name: "Harbor Notes" }).first().waitFor({ timeout: STEP }),
        );
        yield* appWindows(app).pipe(
          Effect.repeat({ until: (count) => count === 1, schedule: Schedule.spaced("200 millis") }),
          Effect.timeout(STEP),
        );

        // The Apps page uninstalls it: its other window closes, and its entry goes.
        yield* Effect.promise(async () => {
          await back.getByRole("button", { name: "Menu" }).first().click({ timeout: STEP });
          await back.getByRole("menuitem", { name: "Apps" }).click({ timeout: STEP });
          await back.getByText("Harbor", { exact: true }).waitFor({ timeout: STEP });
          await back.getByRole("button", { name: "Uninstall", exact: true }).click();
          await back
            .getByRole("alertdialog")
            .getByRole("button", { name: "Uninstall", exact: true })
            .click({ timeout: STEP });
          await back.getByText("No apps yet.", { exact: false }).waitFor({ timeout: STEP });
        });
        yield* appWindows(app).pipe(
          Effect.repeat({ until: (count) => count === 0, schedule: Schedule.spaced("200 millis") }),
          Effect.timeout(STEP),
        );
        assert.isFalse(yield* fs.exists(`${applications}/${entryFile}`));
      }),
    180_000,
  );
});
