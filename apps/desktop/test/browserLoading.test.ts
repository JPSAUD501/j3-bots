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
import {
  bubbleOf,
  launch,
  linkTo,
  mainWindow,
  openBrowser,
  pairFromLink,
  STEP,
} from "./electron.ts";

// The desktop app's browser as a page is on its way and as one fails to
// open: the bar shows the address asked for at once, says "Not secure" for
// a plain http: site, keeps its width whatever the page's zoom and the bots
// on it add, its zoom's bubble resets the zoom, and a page that did not open says why, in a title of its own
// for each cause. A certificate no one trusts can be gone past by the person,
// not by a bot, and not for a site that uses HSTS. The names are the test's own:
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

/**
 * A site over https whose certificate is self-signed: no browser trusts it.
 * With `headers`, it sends them with its page, as HTTP Strict Transport Security.
 */
const untrustedSite = (title: string, headers: Readonly<Record<string, string>> = {}) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const cert = yield* fs.readFileString(Server.TEST_TLS.cert);
    const key = yield* fs.readFileString(Server.TEST_TLS.key);
    return yield* listening(
      NodeHttps.createServer({ cert, key }, (_request, response) =>
        response.writeHead(200, { "content-type": "text/html", ...headers }).end(page(title)),
      ),
    );
  });

it.layer(Layer.mergeAll(Server.layer(Layer.empty), NodeServices.layer), {
  excludeTestServices: true,
})("the desktop app's browser as pages load", (it) => {
  it.effect(
    "shows the address on its way and how safe it is, keeps the bar's width, says why a page failed, and lets the person alone past a certificate error",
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
        const untrusted = yield* untrustedSite("Untrusted");
        const strict = yield* untrustedSite("Strict", {
          "strict-transport-security": "max-age=600; includeSubDomains",
        });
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
        /** The person opens a tab of theirs, which no bot has been on. */
        const newTab = Effect.promise(async () => {
          await address.click({ timeout: STEP });
          await window.keyboard.press("Control+t");
          await window
            .getByRole("tab", { name: "New tab", selected: true })
            .first()
            .waitFor({ timeout: STEP });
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
          await field.getByRole("button", { name: "Zoom: 125%" }).waitFor({ timeout: STEP });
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

        // The magnifier opens the zoom's bubble over the page, whose Reset takes it back to 100%; it
        // closes as the address takes the keys.
        yield* Effect.promise(() =>
          field.getByRole("button", { name: "Zoom: 125%" }).click({ timeout: STEP }),
        );
        const zoom = yield* bubbleOf(app, "zoom");
        yield* Effect.promise(async () => {
          await zoom.getByRole("status").getByText("125%").waitFor({ timeout: STEP });
          await zoom.getByRole("button", { name: "Reset" }).click({ timeout: STEP });
          await zoom.getByRole("status").getByText("100%").waitFor({ timeout: STEP });
        });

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
        // A certificate no one trusts: the way back, and under Advanced the way past it, in a
        // tab of the person's (the bot drove the first one).
        yield* newTab;
        const unsafeSite = `j3-bots.test:${untrusted}`;
        const unsafeUrl = `https://${unsafeSite}/`;
        yield* goTo(unsafeUrl);
        yield* heading(`Your connection to ${unsafeSite} isn’t private`);
        const proceed = window.getByRole("button", { name: `Proceed to ${unsafeSite} (unsafe)` });
        yield* Effect.promise(async () => {
          await window.getByRole("button", { name: "Back to safety" }).waitFor({ timeout: STEP });
          assert.strictEqual(await window.getByRole("button", { name: "Try again" }).count(), 0);
          await window.getByRole("button", { name: "Advanced" }).click({ timeout: STEP });
          await proceed.click({ timeout: STEP });
          // The site's page, which the bar says in red is not secure.
          await window.getByRole("tab", { name: "Untrusted" }).waitFor({ timeout: STEP });
          await field
            .locator(".text-destructive", { hasText: "Not secure" })
            .waitFor({ timeout: STEP });
        });

        // A bot never goes past it: as one comes on, the page loads again and fails for it.
        const passed = yield* listed(unsafeUrl, (tab) => tab.heldBy === null);
        const seen = yield* Effect.exit(browser.tools.snapshot(bot.id, { tab: passed.ref }));
        if (seen._tag === "Success") assert.notStrictEqual(seen.value.title, "Untrusted");
        yield* heading(`Your connection to ${unsafeSite} isn’t private`);
        yield* Effect.promise(async () => {
          await window.getByRole("button", { name: "Advanced" }).click({ timeout: STEP });
          await window
            .getByText("bots never go past this warning", { exact: false })
            .waitFor({ timeout: STEP });
          assert.strictEqual(await proceed.count(), 0);
        });

        // A site that asked to be reached securely alone (HSTS) offers no way past it. Trusted
        // for a moment, it sends the header, which holds for its subdomains too; a subdomain,
        // whose certificate no one trusts, then fails as any would.
        const partition = (trust: boolean) =>
          Effect.promise(async () =>
            app.evaluate(({ session }, trusted) => {
              const shared = session.fromPartition("persist:j3-browser");
              shared.setCertificateVerifyProc(trusted ? (_request, callback) => callback(0) : null);
            }, trust),
          );
        yield* partition(true);
        yield* goTo(`https://hsts.test:${strict}/`);
        yield* Effect.promise(() =>
          window.getByRole("tab", { name: "Strict" }).waitFor({ timeout: STEP }),
        );
        yield* partition(false);
        yield* newTab;
        const strictSite = `sub.hsts.test:${strict}`;
        yield* goTo(`https://${strictSite}/`);
        yield* heading(`Your connection to ${strictSite} isn’t private`);
        yield* Effect.promise(async () => {
          await window.getByRole("button", { name: "Advanced" }).click({ timeout: STEP });
          await window
            .getByText(`You can’t visit ${strictSite} right now`, { exact: false })
            .waitFor({ timeout: STEP });
          assert.strictEqual(
            await window.getByRole("button", { name: `Proceed to ${strictSite} (unsafe)` }).count(),
            0,
          );
        });
      }),
    180_000,
  );
});
