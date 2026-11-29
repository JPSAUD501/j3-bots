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
import { launch, linkTo, mainWindow, openBrowser, pairFromLink, STEP } from "./electron.ts";

// The desktop app's browser as a page is on its way and as one fails to
// open: the bar shows the address asked for at once, says "Not secure" for
// a plain http: site, keeps its width whatever the page's zoom and the bots
// on it add, and a page that did not open says why, in a title of its own
// for each cause. The names are the test's own:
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

it.layer(Layer.mergeAll(Server.layer(Layer.empty), NodeServices.layer), {
  excludeTestServices: true,
})("the desktop app's browser as pages load", (it) => {
  it.effect(
    "shows the address on its way and how safe it is, keeps the bar's width, and says why a page failed",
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
        const main = yield* mainWindow(app);
        yield* pairFromLink(main);
        yield* Effect.promise(() =>
          main.getByText(bot.profile.name).first().click({ timeout: STEP }),
        );
        const window = yield* openBrowser(app, main);
        // A window as narrow as a browser beside a conversation once was.
        yield* Effect.promise(async () =>
          (await app.browserWindow(window)).evaluate((shown) => shown.setSize(900, 700)),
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
