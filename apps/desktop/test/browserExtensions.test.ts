// SPDX-License-Identifier: AGPL-3.0-or-later
import { CommandId, ServerOrigin } from "@j3-bots/contracts";
import * as Server from "@j3-bots/server/testing";
import { it } from "@effect/vitest";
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

// The extensions of the desktop app's browser (decision 0129), as the person
// meets them: uBlock Origin Lite comes on, with its button in the toolbar. A
// page that asks an ad server and a plain host, both on the loopback by the
// browser's host rules, gets only the plain one; the button opens uBO Lite's
// popup under it, which names the page's site, and focus leaving it closes it. Turned off on the extensions
// page, it blocks nothing. Runs sandboxed where CI installs Chromium's
// sandbox helper: without the sandbox the browser runs no extension. Needs
// the web client built and a display (`xvfb-run`), as the smoke does. No real
// site is touched.

const ADDRESS = "Search or type an address";
const UBOL = "uBlock Origin Lite";

/**
 * The page's two requests, asked anew each time, each answered `loaded` or
 * `blocked`, the ad server's first: one that uBO Lite's default lists block
 * outright (Peter Lowe's). Not doubleclick's: a page's fetch there is
 * answered by uBO Lite's own empty stand-in, by design, and loads.
 */
const askingPage = (port: number) => `<!doctype html><html><head><title>Harbor News</title></head>
<body><h1>Harbor News</h1><script>
  const ask = (url) => fetch(url, { mode: "no-cors", cache: "no-store" }).then(() => "loaded", () => "blocked");
  window.asked = () => Promise.all([
    ask("http://a-ads.com:${port}/banner.js"),
    ask("http://harbor.example:${port}/story.js"),
  ]).then((answers) => answers.join(" "));
</script></body></html>`;

/** Runs `code` in the main world of the tab showing `site`, and answers what it gives. */
const inPage = (app: ElectronApplication, site: string, code: string) =>
  Effect.promise(() =>
    app.evaluate(
      ({ webContents }, { site, code }) => {
        const page = webContents
          .getAllWebContents()
          .find((contents) => contents.getURL().startsWith(site));
        if (page === undefined) return Promise.resolve("");
        const answer: Promise<unknown> = page.executeJavaScript(code);
        // A page between two documents answers nothing.
        return answer.then(
          (value) => (typeof value === "string" ? value : JSON.stringify(value)),
          () => "",
        );
      },
      { site, code },
    ),
  );

/** The text of the extension popup the app shows, or "" while none shows. */
const popupText = (app: ElectronApplication) =>
  Effect.promise(() =>
    app.evaluate(({ BaseWindow, WebContentsView }) => {
      for (const window of BaseWindow.getAllWindows())
        for (const view of window.contentView.children)
          if (
            view instanceof WebContentsView &&
            view.getVisible() &&
            view.webContents.getURL().startsWith("chrome-extension://")
          )
            return view.webContents.executeJavaScript("document.body.innerText").then(
              (text: unknown) => (typeof text === "string" ? text : ""),
              () => "",
            );
      return Promise.resolve("");
    }),
  );

it.layer(Layer.mergeAll(Server.layer(Layer.empty), NodeServices.layer), {
  excludeTestServices: true,
})("desktop app's browser extensions", (it) => {
  it.effect(
    "comes with uBO Lite on, which blocks an ad server, opens its popup from its button, and blocks nothing once turned off",
    () =>
      Effect.gen(function* () {
        const bot = yield* (yield* Server.Bots).create({
          commandId: CommandId.make("extensions-bot"),
          draft: { name: "Harbor Bot", job: "" },
        });
        const origin = yield* Server.origin;
        const server = yield* Schema.decodeEffect(ServerOrigin)(origin.origin);
        const { code } = yield* (yield* Server.Devices).startPairing;
        const fs = yield* FileSystem.FileSystem;
        const profile = yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-extensions-" });
        let port = 0;
        const site = yield* fakeSite(() => askingPage(port));
        port = Number(new URL(site).port);

        const app = yield* launch(profile, [
          linkTo({ _tag: "pair", server, code }),
          // Both hosts the page asks, on the fake site; the browser's DNS never leaves the machine.
          "--host-resolver-rules=MAP a-ads.com 127.0.0.1, MAP harbor.example 127.0.0.1",
        ]);
        const main = yield* mainWindow(app);
        yield* pairFromLink(main);
        yield* Effect.promise(() =>
          main.getByText(bot.profile.name).first().click({ timeout: STEP }),
        );
        const window = yield* openBrowser(app, main);
        const screenshot = () =>
          Effect.promise(() =>
            window
              .screenshot({ path: `${import.meta.dirname}/../smoke-failure.png` })
              .catch(() => undefined),
          );
        const until = <A>(read: Effect.Effect<A>, done: (value: A) => boolean) => {
          let last: A | undefined;
          return read.pipe(
            Effect.tap((value) => Effect.sync(() => (last = value))),
            Effect.repeat({ until: done, schedule: Schedule.spaced("200 millis") }),
            Effect.timeout(STEP),
            Effect.tapError(screenshot),
            // What the page last said, for the run's log.
            Effect.catch(() => Effect.die(`still ${JSON.stringify(last)}`)),
          );
        };
        const step = (run: (window: Page) => Promise<unknown>) =>
          Effect.promise(() => run(window)).pipe(Effect.tapDefect(screenshot));

        yield* step(async (window) => {
          await window.getByRole("combobox", { name: ADDRESS }).first().click({ timeout: STEP });
          await window.keyboard.insertText(`${site}/`);
          await window.keyboard.press("Enter");
          await window.getByRole("tab", { name: "Harbor News" }).waitFor({ timeout: STEP });
        });

        // On by default: the ad server's request is blocked, the plain host's loads.
        yield* until(inPage(app, site, "asked()"), (answer) => answer === "blocked loaded");

        // Its button, pinned by default, opens its popup, which names the tab's site. Its
        // text, not its size: under Playwright, Electron sends no `preferred-size-changed`,
        // which sizes a popup, so here it stays as small as it opens.
        yield* step((window) =>
          window.getByRole("button", { name: UBOL }).click({ timeout: STEP }),
        );
        yield* until(popupText(app), (text) => text.includes("127.0.0.1"));
        // Focus leaving it for the window's page closes it, as a menu closes. (A click by
        // Playwright reaches the page alone and moves no focus between views; a person's does.)
        yield* Effect.promise(() =>
          app.evaluate(({ BrowserWindow }) => {
            for (const each of BrowserWindow.getAllWindows()) {
              if (URL.parse(each.webContents.getURL())?.pathname === "/browser")
                each.webContents.focus();
            }
          }),
        );
        yield* until(popupText(app), (text) => text === "");

        // Turned off on the extensions page, it blocks nothing.
        yield* step(async (window) => {
          await window.getByRole("button", { name: "Extensions" }).click({ timeout: STEP });
          await window.getByRole("menuitem", { name: "Manage extensions" }).click({
            timeout: STEP,
          });
          await window.getByRole("switch", { name: new RegExp(`^${UBOL}`) }).click({
            timeout: STEP,
          });
          await window.getByRole("button", { name: UBOL }).waitFor({
            state: "detached",
            timeout: STEP,
          });
          await window.getByRole("tab", { name: "Harbor News" }).click({ timeout: STEP });
          await window.getByRole("button", { name: "Reload" }).first().click({ timeout: STEP });
        });
        yield* until(inPage(app, site, "asked()"), (answer) => answer === "loaded loaded");
      }),
    240_000,
  );
});
