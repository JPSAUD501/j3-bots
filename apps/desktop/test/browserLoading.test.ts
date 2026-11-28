// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalTimers:off -- The fake sites are plain node:http and node:https servers, and the samplers run in the app's own processes, where no Effect runs.
import * as NodeHttp from "node:http";
import * as NodeHttps from "node:https";
import { CommandId, ServerOrigin, type SharedBrowserTab } from "@j3-bots/contracts";
import * as Server from "@j3-bots/server/testing";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as NodeServices from "@effect/platform-node/NodeServices";
import type { ElectronApplication, Page } from "playwright-core";
import { launch, linkTo, mainWindow, pairFromLink, STEP } from "./electron.ts";

// The desktop app's browser as a page is on its way and as one fails to
// open: the bar shows the address asked for at once, says "Not secure" for
// a plain http: site, keeps its width whatever the page's zoom and the bots
// on it add, and a page that did not open says why, in a title of its own
// for each cause. As the browser slides in beside the conversation, its
// page is a still until the slide settles. The names are the test's own:
// Chromium's resolver sends `*.test` to the loopback and finds no
// `nowhere.test`. Needs the web client built and a display (`xvfb-run`), as
// the smoke does. No real site is touched.

const page = (title: string) =>
  `<!doctype html><html><head><title>${title}</title></head><body><h1>${title}</h1></body></html>`;

/** A listener on a free loopback port, closed with the scope; answers its port. */
const listening = (server: NodeHttp.Server | NodeHttps.Server) =>
  Effect.acquireRelease(
    Effect.callback<number>((resume) => {
      server.once("error", (cause) => resume(Effect.die(cause)));
      server.listen(0, "127.0.0.1", () => {
        const address = server.address();
        resume(
          address === null || typeof address === "string"
            ? Effect.die("not an IP listener")
            : Effect.succeed(address.port),
        );
      });
    }),
    () =>
      Effect.callback<void>((resume) => {
        server.closeAllConnections();
        server.close(() => resume(Effect.void));
      }),
  );

/** A port nothing listens on: taken, then let go. */
const closedPort = Effect.scoped(listening(NodeHttp.createServer()));

/**
 * A fake shop over plain http: its front page, and `/slow`, which answers
 * only once `release` is called.
 */
const fakeShop = Effect.gen(function* () {
  const held: Array<NodeHttp.ServerResponse> = [];
  let released = false;
  const answerSlow = (response: NodeHttp.ServerResponse) =>
    response.writeHead(200, { "content-type": "text/html" }).end(page("Slow Page"));
  const server = NodeHttp.createServer((request, response) => {
    if (request.url !== "/slow") {
      response.writeHead(200, { "content-type": "text/html" }).end(page("Fake Shop"));
    } else if (released) answerSlow(response);
    else held.push(response);
  });
  const port = yield* listening(server);
  return {
    port,
    release: () => {
      released = true;
      for (const response of held.splice(0)) answerSlow(response);
    },
  };
});

/** A site over https whose certificate is self-signed: no browser trusts it. */
const untrustedSite = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const cert = yield* fs.readFileString(Server.TEST_TLS.cert);
  const key = yield* fs.readFileString(Server.TEST_TLS.key);
  return yield* listening(
    NodeHttps.createServer({ cert, key }, (_request, response) =>
      response.writeHead(200, { "content-type": "text/html" }).end(page("Untrusted")),
    ),
  );
});

/** Whether a view showing a page of `host` is on screen, in any window the person sees, as often as main can tell for `ms`. */
const viewShownOver = (app: ElectronApplication, host: string, ms: number) =>
  app.evaluate(
    ({ BrowserWindow, WebContentsView }, { host, ms }) =>
      new Promise<ReadonlyArray<{ readonly at: number; readonly shown: boolean }>>((resolve) => {
        const samples: Array<{ readonly at: number; readonly shown: boolean }> = [];
        const until = Date.now() + ms;
        const timer = setInterval(() => {
          const shown = BrowserWindow.getAllWindows().some(
            (window) =>
              window.isVisible() &&
              window.contentView.children.some(
                (view) =>
                  view instanceof WebContentsView &&
                  view.getVisible() &&
                  URL.parse(view.webContents.getURL())?.host === host,
              ),
          );
          samples.push({ at: Date.now(), shown });
          if (Date.now() > until) {
            clearInterval(timer);
            resolve(samples);
          }
        }, 4);
      }),
    { host, ms },
  );

/** Each frame the window's page draws for `ms`: whether the pane slides in, and whether a still of a page is drawn. */
const framesOver = (page: Page, ms: number) =>
  page.evaluate(
    (ms) =>
      new Promise<
        ReadonlyArray<{ readonly at: number; readonly sliding: boolean; readonly still: boolean }>
      >((resolve) => {
        const frames: Array<{
          readonly at: number;
          readonly sliding: boolean;
          readonly still: boolean;
        }> = [];
        const until = Date.now() + ms;
        const frame = () => {
          frames.push({
            at: Date.now(),
            sliding: document
              .getAnimations()
              .some(
                (animation) =>
                  animation instanceof CSSAnimation &&
                  animation.animationName === "pane-in" &&
                  animation.playState === "running",
              ),
            still: document.querySelector('img[src^="data:image/jpeg"]') !== null,
          });
          if (Date.now() > until) resolve(frames);
          else requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      }),
    ms,
  );

it.layer(Layer.mergeAll(Server.layer(Layer.empty), NodeServices.layer), {
  excludeTestServices: true,
})("the desktop app's browser as pages load", (it) => {
  it.effect(
    "shows the address on its way and how safe it is, keeps the bar's width, slides in with a still, and says why a page failed",
    () =>
      Effect.gen(function* () {
        const origin = yield* Server.origin;
        const bot = yield* (yield* Server.Bots).create({
          commandId: CommandId.make("loading-bot"),
          draft: { name: "Loading Bot", job: "" },
        });
        const { code } = yield* (yield* Server.Devices).startPairing;
        const fs = yield* FileSystem.FileSystem;
        const profile = yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-loading-" });
        const server = yield* Schema.decodeEffect(ServerOrigin)(origin.origin);
        const shop = yield* fakeShop;
        const untrusted = yield* untrustedSite;
        const refused = yield* closedPort;
        const browser = yield* Server.Browser;
        const shopHost = `shop.test:${shop.port}`;

        const app = yield* launch(profile, [
          linkTo({ _tag: "pair", server, code }),
          // First match wins: one name nobody has, and every other `.test` name on this computer.
          "--host-resolver-rules=MAP nowhere.test ~NOTFOUND, MAP *.test 127.0.0.1",
        ]);
        const window = yield* mainWindow(app);
        yield* Effect.promise(() =>
          app.evaluate(({ BrowserWindow }) => {
            for (const shown of BrowserWindow.getAllWindows()) {
              if (shown.isVisible()) shown.setSize(1440, 900);
            }
          }),
        );
        const address = window.getByRole("combobox", { name: "Search or type an address" }).first();
        const field = window.locator('[data-slot="address-field"]').first();
        /** The person goes to `url` in the browser's tab in front. */
        const goTo = (url: string) =>
          Effect.promise(async () => {
            await address.click({ timeout: STEP });
            await window.keyboard.insertText(url);
            await window.keyboard.press("Enter");
          });
        const heading = (name: string | RegExp) =>
          Effect.promise(() => window.getByRole("heading", { name }).waitFor({ timeout: STEP }));
        /** The tab at `url` as the server lists it, once `done` takes it. */
        const listed = (url: string, done: (tab: SharedBrowserTab) => boolean) =>
          browser.all.pipe(
            Stream.map(({ tabs }) => tabs.find((tab) => tab.url === url && done(tab))),
            Stream.filter((tab) => tab !== undefined),
            Stream.runHead,
            Effect.flatMap(Effect.fromOption),
            Effect.timeout(STEP),
          );

        yield* pairFromLink(window);
        yield* Effect.promise(async () => {
          await window.getByText(bot.profile.name).first().click({ timeout: STEP });
          await window.getByRole("button", { name: "Open browser" }).click({ timeout: STEP });
        });

        // A plain http: site away from this computer is not secure, and the bar says so.
        const front = `http://${shopHost}/`;
        yield* goTo(front);
        yield* Effect.promise(async () => {
          await window.getByRole("tab", { name: "Fake Shop" }).waitFor({ timeout: STEP });
          await field.getByText("Not secure").waitFor({ timeout: STEP });
        });

        // The page's zoom and a bot on the tab sit inside the bar, which keeps its width.
        const before = yield* Effect.promise(() => field.boundingBox({ timeout: STEP }));
        yield* Effect.promise(async () => {
          await window.getByRole("button", { name: "Menu" }).click({ timeout: STEP });
          const zoomIn = window.getByRole("button", { name: "Zoom in" });
          await zoomIn.click({ timeout: STEP });
          await zoomIn.click({ timeout: STEP });
          await window.keyboard.press("Escape");
        });
        // The person's address holds the tab for them a while: the bot acts once it is free.
        const shared = yield* listed(front, (tab) => tab.heldBy === null);
        yield* browser.tools.act(bot.id, shared.ref, { action: "click", locator: "h1" });
        const after = yield* Effect.promise(async () => {
          await field
            .getByRole("button", { name: "Zoom 125%. Back to 100%" })
            .waitFor({ timeout: STEP });
          // In a bar this narrow the bot's line gives way to the address, inside the field.
          await field
            .getByText(bot.profile.name)
            .first()
            .waitFor({ state: "attached", timeout: STEP });
          return field.boundingBox({ timeout: STEP });
        });
        if (before === null || after === null)
          return assert.fail("the address field was not found");
        assert.approximately(after.width, before.width, 1);

        // A page on its way: the bar shows where it goes before it answers.
        const slow = `http://${shopHost}/slow`;
        yield* goTo(slow);
        yield* Effect.promise(() => address.inputValue({ timeout: STEP })).pipe(
          Effect.repeat({
            until: (value) => value === slow,
            schedule: Schedule.spaced("100 millis"),
          }),
          Effect.timeout(STEP),
        );
        shop.release();
        yield* Effect.promise(() =>
          window.getByRole("tab", { name: "Slow Page" }).waitFor({ timeout: STEP }),
        );

        // Closed and opened again, the browser slides in with a still of its page, and
        // the page itself shows only once the slide has settled.
        yield* Effect.promise(() =>
          window
            .getByRole("complementary")
            .getByRole("button", { name: "Close the browser" })
            .click({ timeout: STEP }),
        );
        yield* Effect.promise(() => viewShownOver(app, shopHost, 0)).pipe(
          Effect.repeat({
            until: (samples) => samples.every((sample) => !sample.shown),
            schedule: Schedule.spaced("100 millis"),
          }),
          Effect.timeout(STEP),
        );
        const [shown, frames] = yield* Effect.promise(() =>
          Promise.all([
            viewShownOver(app, shopHost, 1500),
            framesOver(window, 1500),
            window.getByRole("button", { name: "Open browser" }).click({ timeout: STEP }),
          ]),
        );
        const sliding = frames.filter((frame) => frame.sliding);
        const first = sliding[0];
        const last = sliding.at(-1);
        if (first === undefined || last === undefined)
          return assert.fail("the browser did not slide in");
        assert.isTrue(
          sliding.every((frame) => frame.still),
          "a frame of the slide drew no still of the page",
        );
        assert.isFalse(
          shown.some((sample) => sample.shown && sample.at >= first.at && sample.at <= last.at),
          "the page's view showed while the browser slid in",
        );
        // Settled, the page itself takes the still's place.
        yield* Effect.promise(() => viewShownOver(app, shopHost, 0)).pipe(
          Effect.repeat({
            until: (samples) => samples.some((sample) => sample.shown),
            schedule: Schedule.spaced("100 millis"),
          }),
          Effect.timeout(STEP),
        );

        // Pages that do not open, each with its cause.
        yield* goTo(`http://127.0.0.1:${refused}/`);
        yield* heading(`127.0.0.1:${refused} turned the connection away`);
        yield* goTo("http://nowhere.test/");
        yield* heading("Can’t find nowhere.test");
        // A certificate no one trusts: the way back, and no way past it.
        yield* goTo(`https://j3-bots.test:${untrusted}/`);
        yield* heading(`Your connection to j3-bots.test:${untrusted} isn’t private`);
        yield* Effect.promise(async () => {
          await window.getByRole("button", { name: "Back to safety" }).waitFor({ timeout: STEP });
          assert.strictEqual(await window.getByRole("button", { name: "Try again" }).count(), 0);
        });
      }),
    180_000,
  );
});
