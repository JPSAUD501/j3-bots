// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- The sites that ask are a plain node:https server, and openssl makes the certificates.
import * as NodeChildProcess from "node:child_process";
import * as NodeHttps from "node:https";
import * as NodeTls from "node:tls";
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

// A site that asks for a certificate of the person's, as the person meets it:
// the picker hangs from a chip at the start of the address, over the page,
// names the site and lists the certificates that fit, the one sent holds for
// that site alone, a site that opens in a new tab, or that a worker asks, is
// sent nothing unasked, a file saved from a link asks in the link's tab, the
// app's own windows send none, and a prompt on a tab a bot comes on stays for
// the person, whose Cancel sends none and holds too. The sites are the test's
// own, and ask in a real handshake: how Electron names one is part of what is
// checked.
// The certificates, made as it runs, go in the store of a home of the check's
// own, which Electron can fill on Linux alone. Needs OpenSSL 3, the web client
// built and a display (`xvfb-run`), as the smoke does.

/**
 * The page the person starts from, with a link to a site at `port` that opens
 * in a new tab, and one to a file that another site sends on to a third.
 */
const startPage = (port: number) => `<!doctype html><html><head><title>Fake Intranet</title></head>
<body><h1>Fake Intranet</h1>
<p><a href="https://files.test:${port}/" target="_blank">Files</a></p>
<a style="position: fixed; left: 0; top: 200px" href="https://staff.test/report">Report</a></body></html>`;

/** A page of a site that asks, named by its host. */
const sitePage = (host: string) =>
  `<!doctype html><html><head><title>${host}</title><link rel="icon" href="data:,"></head><body><h1>${host}</h1></body></html>`;

/**
 * Sites on the loopback, whatever their name, that ask for a certificate as
 * the connection is made: their port, and whom the one sent with each request
 * names, `none` without one, after the host the request is for.
 */
const askingSites = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const cert = yield* fs.readFileString(Server.TEST_TLS.cert);
  const key = yield* fs.readFileString(Server.TEST_TLS.key);
  const sent: Array<string> = [];
  const server = yield* Effect.acquireRelease(
    Effect.sync(() =>
      NodeHttps.createServer(
        { cert, key, requestCert: true, rejectUnauthorized: false },
        ({ headers, socket, url }, response) => {
          const name =
            socket instanceof NodeTls.TLSSocket ? socket.getPeerCertificate().subject?.CN : null;
          sent.push(`${headers.host ?? ""}: ${name ?? "none"}`);
          if (url === "/report" && headers.host === "staff.test")
            return void response
              .writeHead(302, { connection: "close", location: `https://docs.test:${port}/report` })
              .end();
          if (url === "/report") return void response.end("The report");
          // The next request makes a connection of its own, which asks again.
          if (headers["sec-fetch-dest"] !== "document")
            return void response.writeHead(204, { connection: "close" }).end();
          response
            .writeHead(200, { connection: "close", "content-type": "text/html" })
            .end(sitePage(headers.host ?? ""));
        },
      ),
    ),
    (server) =>
      Effect.callback<void>((resume) => {
        server.closeAllConnections();
        server.close(() => resume(Effect.void));
      }),
  );
  const port: number = yield* Effect.callback<number>((resume) => {
    server.once("error", (cause) => resume(Effect.die(cause)));
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      resume(
        address === null || typeof address === "string"
          ? Effect.die("not an IP listener")
          : Effect.succeed(address.port),
      );
    });
  });
  return { port, sent };
});

const openssl = (...args: ReadonlyArray<string>) =>
  Effect.callback<void>((resume) => {
    NodeChildProcess.execFile("openssl", args, (failure) =>
      resume(failure === null ? Effect.void : Effect.die(failure)),
    );
  });

/** Certificates of Ana's, in `folder`, as a person takes them into a browser: with their keys. */
const certificatesIn = Effect.fnUntraced(function* (folder: string) {
  // The first Chromium offers is the one that lasts longest.
  const people = [
    { name: "Ana Souza", days: "20" },
    { name: "Ana at the lab", days: "10" },
  ];
  return yield* Effect.forEach(people, ({ name, days }) =>
    Effect.gen(function* () {
      const [cert, key, file] = [
        `${folder}/cert.pem`,
        `${folder}/key.pem`,
        `${folder}/${name}.p12`,
      ];
      const by = ["-CA", Server.TEST_TLS.cert, "-CAkey", Server.TEST_TLS.key];
      const made = ["-newkey", "rsa:2048", "-nodes", "-subj", `/CN=${name}`, "-days", days];
      yield* openssl("req", "-x509", ...by, ...made, "-keyout", key, "-out", cert);
      const both = ["-in", cert, "-inkey", key, "-passout", "pass:"];
      yield* openssl("pkcs12", "-export", ...both, "-out", file);
      return file;
    }),
  );
});

/** Puts `certificates` in the app's store, and has the browser take the sites' own. */
const giveCertificates = (app: ElectronApplication, certificates: ReadonlyArray<string>) =>
  Effect.promise(() =>
    app.evaluate(async ({ app, session }, certificates) => {
      for (const certificate of certificates) {
        const result = await new Promise<number>((resolve) =>
          app.importCertificate({ certificate, password: "" }, resolve),
        );
        if (result !== 0) throw new Error(`The certificate was not taken in: ${result}`);
      }
      session
        .fromPartition("persist:j3-browser")
        .setCertificateVerifyProc((_request, callback) => callback(0));
    }, certificates),
  );

/** Runs `script` in the page that shows `site`, as if a click of the person's led to it. */
const runIn = (app: ElectronApplication, site: string, script: string) =>
  Effect.promise(() =>
    app.evaluate(
      ({ webContents }, { site, script }) => {
        const page = webContents
          .getAllWebContents()
          .find((contents) => contents.getURL().startsWith(site));
        if (page === undefined) throw new Error("no tab shows the site");
        return page.executeJavaScript(`${script};0`, true);
      },
      { site, script },
    ),
  );

/** The person picks Save link as… on the report's link in the page that shows `site`, and `file` in the dialog. */
const savesReport = (app: ElectronApplication, page: Page, site: string, file: string) =>
  Effect.promise(async () => {
    await app.evaluate(
      ({ session, webContents }, { site, file }) => {
        session
          .fromPartition("persist:j3-browser")
          .once("will-download", (_event, item) => item.setSavePath(file));
        const contents = webContents
          .getAllWebContents()
          .find((each) => each.getURL().startsWith(site));
        for (const type of ["mouseDown", "mouseUp"] as const)
          contents?.sendInputEvent({ type, x: 10, y: 210, button: "right", clickCount: 1 });
      },
      { site, file },
    );
    await page.getByRole("menuitem", { name: "Save link as…" }).click({ timeout: STEP });
  });

/** Has a window of the app's own, as those that reach its server, open `url`. */
const opensInApp = (app: ElectronApplication, url: string) =>
  Effect.promise(() =>
    app.evaluate(async ({ BrowserWindow, session }, url) => {
      session.defaultSession.setCertificateVerifyProc((_request, callback) => callback(0));
      const window = new BrowserWindow({ show: false });
      await window.loadURL(url);
      window.destroy();
    }, url),
  );

/** Has the page that shows `site` ask `url` for `count` things at once, as for its pictures, and go on. */
const asks = (app: ElectronApplication, site: string, url: string, count = 1) =>
  runIn(
    app,
    site,
    `for (let nth = 0; nth < ${count}; nth++) fetch(${JSON.stringify(url)} + nth, { mode: "no-cors", credentials: "include", cache: "no-store" }).catch(() => undefined)`,
  );

/** Has that page ask `url` once a worker it starts, which has no tab to ask in, asked it and ended. */
const asksAfterWorker = (app: ElectronApplication, site: string, url: string) => {
  const get = `fetch(${JSON.stringify(url)}, { mode: "no-cors", credentials: "include", cache: "no-store" })`;
  const worker = `onconnect = ({ ports: [page] }) => { const done = () => page.postMessage("done"); ${get}.then(done, done); }`;
  return runIn(
    app,
    site,
    `new SharedWorker("data:text/javascript," + encodeURIComponent(${JSON.stringify(worker)})).port.onmessage = () => ${get}.catch(() => undefined)`,
  );
};

it.layer(Layer.mergeAll(Server.layer(Layer.empty), NodeServices.layer), {
  excludeTestServices: true,
})("a site that asks for a certificate in the desktop app's browser", (it) => {
  it.effect(
    "asks the person with Chrome's picker, keeps the answer for the site, and keeps the prompt for the person as a bot comes on",
    () =>
      Effect.gen(function* () {
        const origin = yield* Server.origin;
        const bot = yield* (yield* Server.Bots).create({
          commandId: CommandId.make("certificates-bot"),
          draft: { name: "Intranet Bot", job: "" },
        });
        const { code } = yield* (yield* Server.Devices).startPairing;
        const fs = yield* FileSystem.FileSystem;
        const profile = yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-certificates-" });
        const server = yield* Schema.decodeEffect(ServerOrigin)(origin.origin);
        const asking = yield* askingSites;
        const site = yield* fakeSite(startPage(asking.port));
        const browser = yield* Server.Browser;

        const app = yield* launch(
          profile,
          [
            linkTo({ _tag: "pair", server, code }),
            // One site at the port a secure address leaves out, and one at another.
            `--host-resolver-rules=MAP staff.test:443 127.0.0.1:${asking.port}, MAP *.test 127.0.0.1`,
          ],
          { home: profile },
        );
        yield* giveCertificates(app, yield* certificatesIn(profile));
        const main = yield* mainWindow(app);
        /** The first `count` answers the sites got, once there are as many. */
        const sent = (count: number) =>
          Effect.sync(() => asking.sent.slice()).pipe(
            Effect.repeat({
              until: (all) => all.length >= count,
              schedule: Schedule.spaced("100 millis"),
            }),
            Effect.timeout(STEP),
          );
        yield* pairFromLink(main);
        yield* Effect.promise(() =>
          main.getByText(bot.profile.name).first().click({ timeout: STEP }),
        );
        const page = yield* openBrowser(app, main);
        yield* Effect.promise(async () => {
          const address = page.getByRole("combobox", { name: "Search or type an address" });
          await address.first().click({ timeout: STEP });
          await page.keyboard.insertText(`${site}/`);
          await page.keyboard.press("Enter");
          await page.getByRole("tab", { name: "Fake Intranet" }).waitFor({ timeout: STEP });
        });

        // The picker lists each certificate with its issuer, the first chosen, as Chrome's does.
        // The page makes three connections to the site at once: one answer does for them all.
        yield* asks(app, site, "https://staff.test/", 3);
        const bubble = yield* bubbleOf(app, "site");
        const promptOf = (host: string) =>
          bubble.getByRole("dialog", { name: `${host} asks for a certificate to identify you` });
        /** Sends the certificate that is not the first, once the prompt names `host`. */
        const sendsLabs = async (host: string) => {
          const prompt = promptOf(host);
          await prompt.waitFor({ timeout: STEP });
          const first = prompt.getByRole("radio", { name: /^Ana Souza/ });
          await first.waitFor({ timeout: STEP });
          assert.strictEqual(await first.getAttribute("aria-checked"), "true");
          assert.include(await first.textContent(), "Issued by j3-bots.test");
          await prompt.getByRole("radio", { name: /^Ana at the lab/ }).click({ timeout: STEP });
          await prompt.getByRole("button", { name: "Send" }).click({ timeout: STEP });
          await prompt.waitFor({ state: "hidden", timeout: STEP });
        };
        yield* Effect.promise(() => sendsLabs("staff.test"));
        const toStaff = "staff.test: Ana at the lab";
        assert.deepStrictEqual(yield* sent(3), [toStaff, toStaff, toStaff]);

        // The same site asks again: what the person sent goes, with nothing asked.
        yield* asks(app, site, "https://staff.test/");
        assert.strictEqual((yield* sent(4))[3], toStaff);

        // A site a link opens in a new tab asks before the tab is there: in the tab of the link.
        const files = `files.test:${asking.port}`;
        yield* runIn(app, site, `document.querySelector("a").click()`);
        yield* Effect.promise(async () => {
          await sendsLabs(files);
          await page.getByRole("tab", { name: files }).waitFor({ timeout: STEP });
          await page.getByRole("tab", { name: "Fake Intranet" }).click({ timeout: STEP });
        });
        assert.strictEqual((yield* sent(5))[4], `${files}: Ana at the lab`);

        // A link's file, saved from the page's menu, is sent on to a site that asks: the person
        // is asked in the link's tab, and nothing is asked for the site they answered.
        const docs = `docs.test:${asking.port}`;
        const report = `${profile}/report.txt`;
        yield* savesReport(app, page, site, report);
        yield* Effect.promise(() => sendsLabs(docs));
        assert.deepStrictEqual((yield* sent(7)).slice(5), [toStaff, `${docs}: Ana at the lab`]);
        const saved = yield* fs
          .readFileString(report)
          .pipe(Effect.retry(Schedule.spaced("100 millis")), Effect.timeout(STEP));
        assert.strictEqual(saved, "The report");

        // A window of the app's own has no one to ask, and reaches a site that can do without.
        const own = `own.test:${asking.port}`;
        yield* opensInApp(app, `https://${own}/`);
        assert.strictEqual((yield* sent(8))[7], `${own}: none`);

        // Another site asks, a worker first: nothing goes before the person answers for it, the
        // worker's request leaves it theirs to answer, and as a bot comes on the tab the prompt
        // stays for them.
        // The address the person typed held the tab for them until the server published
        // that their hold ended, 10 s on (`BROWSER_PERSON_HOLD_MS`).
        const vpn = `vpn.test:${asking.port}`;
        const prompt = promptOf(vpn);
        yield* asksAfterWorker(app, site, `https://${vpn}/`);
        yield* Effect.promise(() => prompt.waitFor({ timeout: STEP }));
        const tab = yield* browser.all.pipe(
          Stream.map(({ tabs }) =>
            tabs.find((tab) => tab.url.startsWith(site) && tab.heldBy === null),
          ),
          Stream.filter((tab): tab is SharedBrowserTab => tab !== undefined),
          Stream.runHead,
          Effect.flatMap(Effect.fromOption),
          Effect.timeout(STEP),
        );
        yield* browser.tools.act(Server.by(bot.id), tab.ref, { action: "click", locator: "h1" });
        assert.isTrue(yield* Effect.promise(() => prompt.isVisible()));
        assert.strictEqual(asking.sent.length, 8);

        // Cancel sends none, and that holds for the site too.
        yield* Effect.promise(async () => {
          await prompt.getByRole("button", { name: "Cancel" }).click({ timeout: STEP });
          await prompt.waitFor({ state: "hidden", timeout: STEP });
        });
        assert.strictEqual((yield* sent(9))[8], `${vpn}: none`);
        yield* asks(app, site, `https://${vpn}/`);
        assert.strictEqual((yield* sent(10))[9], `${vpn}: none`);
      }),
    { timeout: 180_000 },
  );
});
