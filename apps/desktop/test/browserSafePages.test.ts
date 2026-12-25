// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- The network's sites are plain node:http and node:https servers.
import * as NodeHttp from "node:http";
import * as NodeHttps from "node:https";
import * as NodeNet from "node:net";
import { CommandId, ServerOrigin } from "@j3-bots/contracts";
import * as Server from "@j3-bots/server/testing";
import { assert, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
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
// of its own, which answers the page that opened it and closes itself. A page
// at a plain address is asked for securely first; a site with no secure
// connection opens once the person goes on to it, and from then on. Needs
// the web client built and a display (`xvfb-run`), as the smoke does. No real
// site is touched.

/** A button that fills the page's top corner, for a click there, which runs `does`. */
const button = (does: string) =>
  `<button style="position:fixed;inset:0 auto auto 0;width:200px;height:100px" onclick="${does}">Go</button>`;

const DEALS = `<!doctype html><html><head><title>Deals</title></head><body>
${button("window.open('/sign-in','signin','width=420,height=380')")}
<script>
  setTimeout(() => {
    open('/offer','offer','width=420,height=380');
    document.title = open('/ad') === null ? 'Deals: no ad' : 'Deals: ad';
  }, 200);
  addEventListener('message', (event) => { document.title = event.data; });
</script></body></html>`;

const SIGN_IN = `<!doctype html><html><head><title>Sign in</title></head><body>
${button("opener.postMessage('Signed in','*');window.close()")}
</body></html>`;

const OFFER = `<!doctype html><html><head><title>Offer</title></head><body>
${button("window.open('','note','width=420,height=380').document.write('Written by its opener')")}
</body></html>`;

const PAGES: Readonly<Record<string, string>> = {
  "/ad": "<!doctype html><title>Ad</title>",
  "/offer": OFFER,
  "/sign-in": SIGN_IN,
};
const serve = (path: string) => PAGES[path] ?? DEALS;

/** Clicks the button of the page at `address`, as the window system gives the page a click. */
const clickIn = (app: ElectronApplication, address: string) =>
  Effect.promise(() =>
    app.evaluate(async ({ webContents }, address) => {
      const contents = webContents.getAllWebContents().find((each) => each.getURL() === address);
      if (contents === undefined || contents.isLoading()) return false;
      // Chromium drops a click on a page it has not drawn yet.
      await contents.executeJavaScript(
        "new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(() => drawn(0))))",
      );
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
const popupWindow = (app: ElectronApplication, address: string) =>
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
          .getByTitle(address)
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

const titled = (title: string, body = "") =>
  `<!doctype html><html><head><title>${title}</title></head><body>${body}</body></html>`;

/** `server` on a free loopback port, closed with the scope; answers its port. */
const listening = (server: NodeNet.Server) =>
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
    () => Effect.sync(() => server.close()),
  );

/**
 * A network of the test's own, behind a proxy: `secure.example.com`, which
 * answers over `https:`, and at `/to/<address>` sends on to that plain
 * address; `loop.example.net`, which over `https:` sends back to its plain
 * address; `slow.example.net`, whose `https:` never answers (`waited`, once
 * asked for); `nas.example.com`, which leads into a private network and
 * answers over `https:`; and every other site, which answers over plain
 * `http:` alone.
 * A plain page is titled apart from its host, which a tab shows before its page comes.
 * Each page has a button that runs what `does` has for its host. `inClear`
 * has the addresses asked for with no secure connection.
 */
const network = (does: Readonly<Record<string, string>>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const [cert, key] = yield* Effect.all([
      fs.readFileString(Server.TEST_TLS.cert),
      fs.readFileString(Server.TEST_TLS.key),
    ]);
    const secure = yield* listening(
      NodeHttps.createServer({ cert, key }, (request, response) => {
        const { headers, url = "/" } = request;
        const to =
          headers.host === "loop.example.net"
            ? `loop.example.net${url}`
            : url.startsWith("/to/")
              ? url.slice("/to/".length)
              : null;
        if (to !== null) response.writeHead(302, { location: `http://${to}` }).end();
        else
          response
            .writeHead(200, { "content-type": "text/html" })
            .end(titled("Secure Shop", button(does["secure.example.com"] ?? "")));
      }),
    );
    const waited = yield* Deferred.make<void>();
    const inClear: Array<string> = [];
    const proxy = NodeHttp.createServer((request, response) => {
      const url = request.url ?? "";
      inClear.push(url);
      const host = URL.parse(url)?.hostname ?? "";
      response
        .writeHead(200, { "content-type": "text/html" })
        .end(titled(`Plain ${host}`, button(does[host] ?? "")));
    });
    proxy.on("connect", (request: NodeHttp.IncomingMessage, client: NodeNet.Socket) => {
      client.on("error", () => client.destroy());
      if (request.url === "slow.example.net:443") {
        Deferred.doneUnsafe(waited, Effect.void);
        return;
      }
      if (
        !/^(?:secure\.example\.com|loop\.example\.net|nas\.example\.com):443$/.test(
          request.url ?? "",
        )
      ) {
        client.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
        return;
      }
      const site = NodeNet.connect(secure, "127.0.0.1", () => {
        client.write("HTTP/1.1 200 OK\r\n\r\n");
        site.pipe(client);
        client.pipe(site);
      });
      site.on("error", () => client.destroy());
      client.on("close", () => site.destroy());
    });
    const port = yield* listening(proxy);
    const args = [
      `--proxy-server=http://127.0.0.1:${port}`,
      // No name is looked up outside the test.
      "--host-resolver-rules=MAP nas.example.com 192.168.0.5, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost",
    ];
    return { inClear, waited, args };
  });

/**
 * A shop with a payment frame and an ad's, each of another site, and a bank that keeps the person
 * signed in with a cookie for its own pages alone. The ad, with no click, sends the bank a form
 * and opens the bank's offer under the name of the payment frame. `asked` has what the bank was
 * asked for and the cookies that came with it.
 */
const shopWithAd = Effect.gen(function* () {
  const asked: Array<string> = [];
  const port = yield* listening(
    NodeHttp.createServer((request, response) => {
      const { headers, method = "", url = "/" } = request;
      const at = `localhost:${headers.host?.split(":")[1] ?? ""}`;
      const site = headers.host?.split(".")[0] ?? "";
      response.setHeader("content-type", "text/html");
      if (site === "bank" && url !== "/favicon.ico") {
        asked.push(`${method} ${url} ${headers.cookie ?? "no cookie"}`);
        response.setHeader("set-cookie", "signed=in; SameSite=Strict");
      }
      const frame = (name: string) =>
        `<iframe name="${name}" src="http://${name}.${at}/"></iframe>`;
      const bodies: Readonly<Record<string, string>> = {
        shop: `${frame("payment")}<script>addEventListener("load", () => {
          document.body.insertAdjacentHTML("beforeend", ${JSON.stringify(frame("ad"))});
        })</script>`,
        ad: `<form method="post" target="_blank" action="http://bank.${at}/transfer"></form><script>
          document.forms[0].submit();
          setTimeout(() => open("http://bank.${at}/offer", "payment", "width=420,height=380"), 200);
        </script>`,
      };
      response.end(titled(site, bodies[site] ?? ""));
    }),
  );
  return { asked, at: (site: string) => `http://${site}.localhost:${port}` };
});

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

/** Has the browser take the test's own certificate, which no one trusts. */
const trusting = (app: ElectronApplication) =>
  Effect.promise(() =>
    app.evaluate(({ session }) =>
      session
        .fromPartition("persist:j3-browser")
        .setCertificateVerifyProc((_request, callback) => callback(0)),
    ),
  );

/** The page that says `site` has no secure connection. */
const warningIn = (window: Page) => (site: string) =>
  window.getByRole("heading", { name: `${site} doesn’t offer a secure connection` });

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
          // In front, not only in the strip: it would come over the tab gone back to.
          await window
            .getByRole("tab", { name: "Ad", exact: true, selected: true })
            .waitFor({ timeout: STEP });
          await tab("Deals: no ad").click({ timeout: STEP });
          await window.getByRole("button", { name: "Pop-ups blocked" }).click({ timeout: STEP });
        });
        // One that asked for a size opens as it would have: at it, with the page that opened it.
        const again = yield* bubbleOf(app, "popups");
        yield* Effect.promise(async () => {
          const offer = again.getByRole("button", { name: `${site}/offer` });
          await offer.waitFor({ timeout: STEP });
          // Escape closes one the pointer opened, and its icon opens it again at once.
          await again.keyboard.press("Escape");
          const icon = (expanded: boolean) =>
            window.getByRole("button", { name: "Pop-ups blocked", expanded });
          await icon(false).click({ timeout: STEP });
          await icon(true).waitFor({ timeout: STEP });
          await offer.click({ timeout: STEP });
        });
        const offer = yield* popupWindow(app, `${site}/offer`);
        const opened = yield* Effect.promise(async () => ({
          size: await (await app.browserWindow(offer)).evaluate((own) => own.getContentSize()),
          opener: await app.evaluate(
            ({ webContents }, address) =>
              webContents
                .getAllWebContents()
                .find((each) => each.getURL() === address)
                ?.executeJavaScript("opener !== null"),
            `${site}/offer`,
          ),
        }));
        assert.deepStrictEqual(opened, { size: [420, 416], opener: true });
        // Opened, they are no longer ones to open.
        yield* Effect.promise(async () => {
          await window
            .getByRole("button", { name: "Pop-ups blocked" })
            .waitFor({ state: "hidden", timeout: STEP });
        });

        // A window with no address shows the page its opener wrote in it.
        yield* clickIn(app, `${site}/offer`);
        yield* popupWindow(app, "about:blank");
        yield* Effect.promise(() =>
          app.evaluate(({ BaseWindow, WebContentsView }) =>
            BaseWindow.getAllWindows().some((each) =>
              each.contentView.children.some(
                (view) =>
                  view instanceof WebContentsView &&
                  view.getVisible() &&
                  view.webContents.getURL() === "about:blank",
              ),
            ),
          ),
        ).pipe(
          Effect.repeat({ until: (shown) => shown, schedule: Schedule.spaced("100 millis") }),
          Effect.timeout(STEP),
        );

        yield* clickIn(app, `${site}/`);
        const popup = yield* popupWindow(app, `${site}/sign-in`);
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

  it.effect(
    "opens a blocked window as the frame that asked for it, never as the page or the browser",
    () =>
      Effect.gen(function* () {
        const { asked, at } = yield* shopWithAd;
        const { app, window, go, tab } = yield* personBrowser("popup-asker");
        yield* Effect.promise(async () => {
          await go(`${at("bank")}/`);
          await tab("bank").waitFor({ timeout: STEP });
          await go(`${at("shop")}/`);
          await window.getByRole("button", { name: "Pop-ups blocked" }).click({ timeout: STEP });
        });
        const bubble = yield* bubbleOf(app, "popups");
        yield* Effect.promise(async () => {
          const offer = bubble.getByRole("button", { name: `${at("bank")}/offer` });
          await offer.waitFor({ timeout: STEP });
          // Sent by the browser, the form would come with the person's cookies.
          assert.strictEqual(
            await bubble.getByRole("button", { name: `${at("bank")}/transfer` }).count(),
            0,
          );
          asked.length = 0;
          await offer.click({ timeout: STEP });
        });
        yield* popupWindow(app, `${at("bank")}/offer`);
        const opened = yield* Effect.promise(() =>
          app.evaluate(
            ({ webContents }, [shop, offer]) => {
              const pages = webContents.getAllWebContents();
              return {
                frames: pages
                  .find((each) => each.getURL() === shop)
                  ?.mainFrame.frames.map((frame) => frame.url),
                opener: pages.find((each) => each.getURL() === offer)?.opener?.url,
              };
            },
            [`${at("shop")}/`, `${at("bank")}/offer`] as const,
          ),
        );
        assert.deepStrictEqual(opened, {
          frames: [`${at("payment")}/`, `${at("ad")}/`],
          opener: `${at("ad")}/`,
        });
        assert.deepStrictEqual(asked, ["GET /offer no cookie"]);
      }),
    180_000,
  );

  it.effect(
    "asks for a page securely first, and keeps the person's word for a site that has no secure connection",
    () =>
      Effect.gen(function* () {
        const { inClear, args } = yield* network({
          "old.example.org": "location.href='http://older.example.net/'",
          "older.example.net":
            "window.open('http://secure.example.com/','shop','width=420,height=380')",
        });
        const home = yield* fakeSite(titled("Router"));
        const { app, window, go, tab } = yield* personBrowser("secure", args);
        yield* trusting(app);
        const warning = warningIn(window);
        const info = window.getByRole("button", { name: "About this site" });

        // Nothing on this computer or the person's own network is asked for securely, but for an
        // address typed with no scheme, which opens the way its site has.
        yield* Effect.promise(async () => {
          await go(`${home}/`);
          await tab("Router").waitFor({ timeout: STEP });
          await go("nas.example.com");
          await tab("Secure Shop").waitFor({ timeout: STEP });
          await go("192.168.0.1");
          await tab("Plain 192.168.0.1").waitFor({ timeout: STEP });
          assert.deepStrictEqual(
            new Set(inClear.map((url) => URL.parse(url)?.hostname)),
            new Set(["192.168.0.1"]),
          );

          await go("http://secure.example.com/");
          await tab("Secure Shop").waitFor({ timeout: STEP });
          await info.click({ timeout: STEP });
          await window.getByRole("button", { name: "Connection is secure" }).click();
          await window.getByText(Server.TEST_TLS.name).first().waitFor({ timeout: STEP });
          await window.keyboard.press("Escape");

          // A site with no secure connection waits for the person.
          await go("old.example.org");
          await warning("old.example.org").waitFor({ timeout: STEP });
          assert.isTrue(inClear.every((url) => URL.parse(url)?.hostname === "192.168.0.1"));
          await window.getByRole("button", { name: "Go back" }).click({ timeout: STEP });
          await tab("Secure Shop").waitFor({ timeout: STEP });
          await window.getByRole("button", { name: "Forward" }).click({ timeout: STEP });
          await warning("old.example.org").waitFor({ timeout: STEP });
          // Gone back to, it waits again, in its place of the tab's history.
          await go(`${home}/`);
          await tab("Router").waitFor({ timeout: STEP });
          await window.getByRole("button", { name: "Back" }).first().click({ timeout: STEP });
          await warning("old.example.org").waitFor({ timeout: STEP });
          await window.getByRole("button", { name: "Forward" }).click({ timeout: STEP });
          await tab("Router").waitFor({ timeout: STEP });
          await window.getByRole("button", { name: "Back" }).first().click({ timeout: STEP });
          await warning("old.example.org").waitFor({ timeout: STEP });
          await window.getByRole("button", { name: "Continue to site" }).click({ timeout: STEP });
          await tab("Plain old.example.org").waitFor({ timeout: STEP });
          await info.click({ timeout: STEP });
          await window.getByText("Connection is not secure").waitFor({ timeout: STEP });
          await window.keyboard.press("Escape");
        });

        // A link is asked for as an address typed is, and the site before it opens as decided.
        yield* clickIn(app, "http://old.example.org/");
        yield* Effect.promise(async () => {
          await warning("older.example.net").waitFor({ timeout: STEP });
          await window.getByRole("button", { name: "Continue to site" }).click({ timeout: STEP });
          await tab("Plain older.example.net").waitFor({ timeout: STEP });
          await window.getByRole("button", { name: "Back" }).first().click({ timeout: STEP });
          await tab("Plain old.example.org").waitFor({ timeout: STEP });
          await window.getByRole("button", { name: "Forward" }).click({ timeout: STEP });
          await tab("Plain older.example.net").waitFor({ timeout: STEP });
        });
        yield* clickIn(app, "http://older.example.net/");
        // The first page of a window it opens is, too.
        yield* popupWindow(app, "https://secure.example.com/");
        assert.isFalse(inClear.some((url) => url.includes("secure.example.com")));
      }),
    180_000,
  );

  it.effect(
    "asks securely for the plain page another one sends on to, whoever took the tab there",
    () =>
      Effect.gen(function* () {
        const { inClear, waited, args } = yield* network({
          "old.example.org":
            "onmessage=()=>{shop.location='https://secure.example.com/to/slow.example.net/'};shop=window.open('https://secure.example.com/')",
          "older.example.net": "window.open('https://secure.example.com/to/opened.example.net/')",
          "secure.example.com": "opener.postMessage(0,'*')",
          "loop.example.net":
            "const form=document.createElement('form');form.method='post';form.action='https://secure.example.com/to/sent.example.net/';document.body.append(form);form.submit()",
        });
        const { app, window, go, tab } = yield* personBrowser("onward", args);
        yield* trusting(app);
        const warning = warningIn(window);
        const goOn = async (site: string) => {
          await warning(site).waitFor({ timeout: STEP });
          await window.getByRole("button", { name: "Continue to site" }).click({ timeout: STEP });
          await tab(`Plain ${site}`).waitFor({ timeout: STEP });
        };

        // Where the person goes on to keeps the place in the page the address named.
        yield* Effect.promise(async () => {
          await go("https://secure.example.com/to/onward.example.net/page#part");
          await goOn("onward.example.net");
          await go("loop.example.net/page#part");
          await goOn("loop.example.net");
        });
        // Its form is sent, and the page it leads to asked for.
        yield* clickIn(app, "http://loop.example.net/page#part");
        yield* Effect.promise(async () => {
          await warning("sent.example.net").waitFor({ timeout: STEP });
          await go("older.example.net");
          await goOn("older.example.net");
        });
        yield* clickIn(app, "http://older.example.net/");
        yield* Effect.promise(async () => {
          await warning("opened.example.net").waitFor({ timeout: STEP });
          await go("old.example.org");
          await goOn("old.example.org");
        });
        // Taken elsewhere by the page that opened it, the tab names the page it still shows.
        yield* clickIn(app, "http://old.example.org/");
        yield* Effect.promise(() =>
          window
            .getByRole("tab", { name: "Secure Shop", selected: true })
            .waitFor({ timeout: STEP }),
        );
        yield* clickIn(app, "https://secure.example.com/");
        yield* Deferred.await(waited);
        const named = yield* Effect.promise(() =>
          window
            .getByRole("combobox", { name: "Search or type an address" })
            .first()
            .inputValue({ timeout: STEP }),
        );
        assert.strictEqual(named, "https://secure.example.com/");
        assert.deepStrictEqual(
          new Set(inClear.map((url) => URL.parse(url)?.hostname)),
          new Set([
            "onward.example.net",
            "loop.example.net",
            "older.example.net",
            "old.example.org",
          ]),
        );
      }),
    180_000,
  );
});
