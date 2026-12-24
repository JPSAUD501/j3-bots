// SPDX-License-Identifier: AGPL-3.0-or-later
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { BrowserTabRef } from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as HttpServer from "effect/http/HttpServer";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as NetAddress from "effect/net/NetAddress";
import * as Schedule from "effect/Schedule";
import { failureOf, launchServerHost } from "./ServerHost.ts";

describe("why the server's browser did not start", () => {
  it("is its sandbox when Chrome or Playwright says the sandbox failed", () => {
    // Playwright's words for a sandbox the host blocks, as on Ubuntu 23.10 and later.
    const playwright =
      "Error: Target page, context or browser has been closed\nBrowser logs:\nChromium sandboxing failed!";
    assert.strictEqual(failureOf(new Error(playwright)).reason, "sandbox");
    assert.strictEqual(
      failureOf(new Error("FATAL: No usable sandbox! Update your kernel")).reason,
      "sandbox",
    );
  });

  it("is missing libraries, or something else", () => {
    assert.strictEqual(
      failureOf(new Error("error while loading shared libraries: libnss3.so")).reason,
      "libraries",
    );
    assert.strictEqual(failureOf(new Error("Timed out")).reason, "other");
  });
});

/** A profile folder of the test's own, as the server keeps one under its home. */
const tempProfile = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.makeTempDirectoryScoped({ prefix: "j3-server-browser-profile-" });
});

// The server's own browser against a page this test serves on the loopback:
// nothing leaves the machine.

/** A Chromium to drive; CI and the checks set it, and without one these tests are skipped. */
const executablePath = process.env["J3_TEST_CHROMIUM"];

/** An invented site's icon: a circle. */
const ICON_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="7" fill="#7a3b1d"/></svg>';

/**
 * The origin of a page served on the loopback, with its icon, for as long as
 * the scope lives. `/headers` shows the request headers its navigation carried.
 */
const localSite = Effect.gen(function* () {
  yield* HttpServer.serveEffect(
    Effect.map(HttpServerRequest.HttpServerRequest, (request) => {
      const path = new URL(request.url, "http://site").pathname;
      if (path === "/icon.svg")
        return HttpServerResponse.text(ICON_SVG, { contentType: "image/svg+xml" });
      return path === "/headers"
        ? HttpServerResponse.text(
            `<!doctype html><title>Headers</title><pre id="h">${JSON.stringify(request.headers)}</pre>`,
            { contentType: "text/html" },
          )
        : HttpServerResponse.text(
            '<!doctype html><meta name="viewport" content="width=device-width"><title>Signed in</title><link rel="icon" href="/icon.svg">',
            { contentType: "text/html" },
          );
    }),
  );
  const { address } = yield* HttpServer.HttpServer;
  if (!NetAddress.isInetAddress(address))
    return yield* Effect.die("The test server listens on TCP");
  return `http://127.0.0.1:${address.port}`;
});

/** What a page tells of the browser it runs in. */
const decodeSeen = Schema.decodeUnknownSync(
  Schema.Struct({
    agent: Schema.String,
    webdriver: Schema.Boolean,
    fedCm: Schema.Boolean,
    sent: Schema.Record(Schema.String, Schema.String),
  }),
);

describe.skipIf(executablePath === undefined)("the server's browser", () => {
  it.live(
    "says what it is: headless Chrome under automation, with nothing changed in its requests",
    () =>
      Effect.gen(function* () {
        if (executablePath === undefined) return;
        const origin = yield* localSite;
        const host = yield* launchServerHost({
          executable: executablePath,
          platform: "linux64",
          profile: yield* tempProfile,
        });
        const tab = BrowserTabRef.make("tab-1");
        yield* host.open({ tab, url: `${origin}/headers`, background: true, private: false });
        const { value } = yield* host.evaluate({
          tab,
          expression: `({
            agent: navigator.userAgent,
            webdriver: navigator.webdriver,
            fedCm: typeof IdentityCredential !== "undefined",
            sent: JSON.parse(document.getElementById("h").textContent),
          })`,
          awaitPromise: false,
        });
        const seen = decodeSeen(value);
        assert.match(seen.agent, /HeadlessChrome\/\d+/);
        assert.isTrue(seen.webdriver);
        // Off, so "Sign in with Google" falls back to its pop-up, which a viewer shows.
        assert.isFalse(seen.fedCm);
        assert.strictEqual(seen.sent["user-agent"], seen.agent);
        const hello = yield* host.hello;
        assert.strictEqual(hello.browser.userAgent, seen.agent);
        assert.isUndefined(hello.capabilities.automation);
      }).pipe(Effect.scoped, Effect.provide([NodeServices.layer, NodeHttpServer.layerTest])),
    60_000,
  );

  it.live(
    "a sign-out clears an origin's storage, and the sessionStorage of its open tab",
    () =>
      Effect.gen(function* () {
        if (executablePath === undefined) return;
        const origin = yield* localSite;
        const host = yield* launchServerHost({
          executable: executablePath,
          platform: "linux64",
          profile: yield* tempProfile,
        });
        const tab = BrowserTabRef.make("tab-1");
        const evaluate = (expression: string) =>
          Effect.map(host.evaluate({ tab, expression, awaitPromise: false }), ({ value }) => value);

        yield* host.writeStorage([{ origin, localStorage: [{ name: "token", value: "t1" }] }]);
        yield* host.open({ tab, url: `${origin}/`, background: true, private: false });
        assert.strictEqual(
          yield* evaluate("sessionStorage.setItem('session', 's1'); localStorage.getItem('token')"),
          "t1",
        );

        yield* host.clearStorage({ origins: [origin] });
        const { origins } = yield* host.readStorage({ origins: [origin], indexedDb: false });
        assert.deepStrictEqual(origins, [{ origin, localStorage: [] }]);
        assert.strictEqual(yield* evaluate("sessionStorage.getItem('session')"), null);
        assert.strictEqual(yield* evaluate("localStorage.getItem('token')"), null);
      }).pipe(Effect.scoped, Effect.provide([NodeServices.layer, NodeHttpServer.layerTest])),
    60_000,
  );

  it.live(
    "draws the icon a page names, and lays the page out at a viewer's area until it has its own again",
    () =>
      Effect.gen(function* () {
        if (executablePath === undefined) return;
        const origin = yield* localSite;
        const host = yield* launchServerHost({
          executable: executablePath,
          platform: "linux64",
          profile: yield* tempProfile,
          // The site is on the loopback, which no icon is fetched from otherwise.
          iconNetwork: "loopback-too",
        });
        const tab = BrowserTabRef.make("tab-1");
        const evaluate = (expression: string) =>
          Effect.map(host.evaluate({ tab, expression, awaitPromise: false }), ({ value }) => value);
        yield* host.open({ tab, url: `${origin}/`, background: true, private: false });

        const icon = yield* host.hello.pipe(
          Effect.map((hello) => hello.icons?.find((each) => each.tab === tab)?.icon),
          Effect.filterOrFail((found) => found !== undefined),
          Effect.retry({ schedule: Schedule.spaced("100 millis"), times: 50 }),
        );
        assert.isTrue(icon?.startsWith("data:image/png;base64,"));

        yield* host.emulate({ tab, view: { width: 390, height: 720, scale: 3, touch: true } });
        assert.deepStrictEqual(yield* evaluate("[innerWidth, navigator.maxTouchPoints > 0]"), [
          390,
          true,
        ]);
        yield* host.emulate({ tab, view: null });
        assert.deepStrictEqual(yield* evaluate("[innerWidth, navigator.maxTouchPoints > 0]"), [
          1280,
          false,
        ]);
      }).pipe(Effect.scoped, Effect.provide([NodeServices.layer, NodeHttpServer.layerTest])),
    60_000,
  );

  it.live(
    "takes in a tab a link opens with Control held, as the tab of the page it was on",
    () =>
      Effect.gen(function* () {
        if (executablePath === undefined) return;
        const origin = yield* localSite;
        const host = yield* launchServerHost({
          executable: executablePath,
          platform: "linux64",
          profile: yield* tempProfile,
        });
        yield* host.hello;
        const opened = yield* host.events.pipe(
          Stream.filter((event) => event.type === "tab.opened"),
          Stream.runHead,
          Effect.forkChild,
        );
        const tab = BrowserTabRef.make("tab-1");
        yield* host.open({ tab, url: `${origin}/`, background: true, private: false });
        yield* host.evaluate({
          tab,
          expression: `document.body.innerHTML = '<a href="/headers">Headers</a>'`,
          awaitPromise: false,
        });
        // A page of the host's own is no tab, though it opens at the same time.
        const [outcome] = yield* Effect.all(
          [
            host.act({
              tab,
              action: { action: "click", locator: "role=link", modifiers: ["Control"] },
            }),
            host.readStorage({ origins: [origin], indexedDb: false }),
          ],
          { concurrency: "unbounded" },
        );
        assert.isTrue(outcome.opened);
        const event = Option.getOrThrow(yield* Fiber.join(opened));
        assert.strictEqual(event.opener, tab);
        yield* host.waitFor({
          tab: event.page.tab,
          condition: { urlIncludes: "/headers", timeoutMs: 10_000 },
        });
        assert.strictEqual(yield* host.tabCount, 2);
      }).pipe(Effect.scoped, Effect.provide([NodeServices.layer, NodeHttpServer.layerTest])),
    60_000,
  );

  it.live(
    "runs the extensions it is given: one whose rule blocks a host keeps a page from it",
    () =>
      Effect.gen(function* () {
        if (executablePath === undefined) return;
        const origin = yield* localSite;
        const fs = yield* FileSystem.FileSystem;
        const extension = yield* fs.makeTempDirectoryScoped({ prefix: "j3-test-extension-" });
        yield* fs.writeFileString(
          `${extension}/manifest.json`,
          JSON.stringify({
            manifest_version: 3,
            name: "Blocks ads.localhost",
            version: "1.0",
            permissions: ["declarativeNetRequest"],
            declarative_net_request: {
              rule_resources: [{ id: "block", enabled: true, path: "rules.json" }],
            },
          }),
        );
        yield* fs.writeFileString(
          `${extension}/rules.json`,
          JSON.stringify([
            {
              id: 1,
              priority: 1,
              action: { type: "block" },
              condition: { requestDomains: ["ads.localhost"] },
            },
          ]),
        );
        const host = yield* launchServerHost({
          executable: executablePath,
          platform: "linux64",
          profile: yield* tempProfile,
          extensions: [extension],
        });
        const tab = BrowserTabRef.make("tab-1");
        yield* host.open({ tab, url: `${origin}/`, background: true, private: false });
        // Chrome takes every `*.localhost` for the loopback, where the page's own site answers.
        const port = new URL(origin).port;
        const asked = yield* host
          .evaluate({
            tab,
            expression: `Promise.all(
              ["http://ads.localhost:${port}/", "http://127.0.0.1:${port}/"].map((url) =>
                fetch(url, { mode: "no-cors", cache: "no-store" }).then(() => "loaded", () => "blocked"),
              ),
            ).then((answers) => answers.join(" "))`,
            awaitPromise: true,
          })
          .pipe(
            Effect.map(({ value }) => value),
            // The extension's rules may come a moment after the browser.
            Effect.repeat({
              until: (value) => value === "blocked loaded",
              schedule: Schedule.spaced("100 millis"),
              times: 50,
            }),
          );
        assert.strictEqual(asked, "blocked loaded");
      }).pipe(Effect.scoped, Effect.provide([NodeServices.layer, NodeHttpServer.layerTest])),
    60_000,
  );
});
