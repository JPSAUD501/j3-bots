// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- The network's sites are plain node:http and node:https servers.
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeHttps from "node:https";
import * as NodeNet from "node:net";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import { TestClock } from "effect/testing";
import { app, BaseWindow, session, WebContentsView } from "electron";
import { usesHsts } from "../src/browser/certificates.ts";
import { type Asker, watchPageDialogs } from "../src/browser/pageDialogs.ts";
import { watchSecureFirst } from "../src/browser/secureFirst.ts";

// What a plain address asked for securely first ends as (src/browser/secureFirst.ts), alone:
// Electron on this file, each case in a page of its own, with the debugger attached as a tab's is,
// and time that passes as the case says. The network is behind a proxy of the check's own. What
// each case ends as goes to stdout, one JSON object a line (secureFirst.test.ts).

const profile = process.env["J3_CHECK_PROFILE"];
if (profile === undefined) throw new Error("The check gave no profile.");
app.setPath("userData", profile);
app.on("window-all-closed", () => undefined);
// No name is looked up outside the check, and two lead into a private network.
app.commandLine.appendSwitch(
  "host-resolver-rules",
  "MAP nas.example.com 192.168.0.5, MAP old.example.com 192.168.0.6, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
);

const LOGIN = { username: "ana", password: "fake-pass-for-the-check" };
const basic = `Basic ${Buffer.from(`${LOGIN.username}:${LOGIN.password}`).toString("base64")}`;

/** The hosts that answer securely; every other refuses it, but `silent.lan`, which says nothing. */
const SECURE = new Set([
  "files.example.org",
  "worker.example.org",
  "behind.example.org",
  "nas.example.com",
  "own.lan",
  "vault.lan",
]);
/** Those whose certificate is their own. `vault.lan` has no plain page. */
const OWN = new Set(["own.lan", "vault.lan"]);

const encodeLine = Schema.encodeSync(
  Schema.fromJsonString(Schema.Struct({ check: Schema.String, end: Schema.Unknown })),
);

const listening = (server: NodeNet.Server) =>
  Effect.callback<number>((resume) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address !== null && typeof address !== "string") resume(Effect.succeed(address.port));
    });
  });

const program = Effect.gen(function* () {
  const tls = `${import.meta.dirname}/../../server/src/testing/tls`;
  const secure = yield* listening(
    NodeHttps.createServer(
      {
        cert: NodeFS.readFileSync(`${tls}/cert.pem`),
        key: NodeFS.readFileSync(`${tls}/key.pem`),
      },
      ({ headers, url }, response) => {
        const page = (body: string) =>
          response.writeHead(200, { "content-type": "text/html" }).end(body);
        if (headers.host === "files.example.org" && headers.authorization !== basic)
          response.writeHead(401, { "www-authenticate": 'Basic realm="Files"' }).end();
        else if (url === "/worker.js")
          response.writeHead(200, { "content-type": "text/javascript" })
            .end(`addEventListener("fetch", (event) => {
              if (event.request.mode === "navigate")
                event.respondWith(new Response('<img src="/never">',
                  { headers: { "content-type": "text/html" } }));
            });`);
        else if (url === "/install")
          page(`<script>
            navigator.serviceWorker.register("/worker.js");
            navigator.serviceWorker.ready.then(() => { document.title = "ready"; });
          </script>`);
        else if (url !== "/never") page("secure");
      },
    ),
  );
  const plain: Array<string> = [];
  const proxy = NodeHttp.createServer(({ url = "" }, response) => {
    plain.push(url);
    if (url === "http://vault.lan/" || url === "http://late.lan/") return void response.destroy();
    response.writeHead(200, { "content-type": "text/html" }).end("plain");
  });
  proxy.on("connect", ({ url = "", headers }: NodeHttp.IncomingMessage, client: NodeNet.Socket) => {
    client.on("error", () => client.destroy());
    const host = url.replace(/:\d+$/, "");
    if (host === "silent.lan") return;
    if (host === "behind.example.org" && headers["proxy-authorization"] !== basic)
      client.end(
        'HTTP/1.1 407 Sign in\r\nProxy-Authenticate: Basic realm="Proxy"\r\nContent-Length: 0\r\n\r\n',
      );
    else if (!SECURE.has(host)) client.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
    else {
      const site = NodeNet.connect(secure, "127.0.0.1", () => {
        client.write("HTTP/1.1 200 OK\r\n\r\n");
        site.pipe(client);
        client.pipe(site);
      });
      site.on("error", () => client.destroy());
    }
  });
  const port = yield* listening(proxy);

  yield* Effect.promise(() => app.whenReady());
  const pages = session.fromPartition("secure-first-check");
  yield* Effect.promise(() => pages.setProxy({ proxyRules: `http://127.0.0.1:${port}` }));
  pages.setCertificateVerifyProc(({ hostname }, callback) => callback(OWN.has(hostname) ? -3 : 0));
  const window = new BaseWindow({ width: 600, height: 400 });

  const open = Effect.gen(function* () {
    const view = new WebContentsView({ webPreferences: { session: pages, sandbox: true } });
    window.contentView.addChildView(view);
    view.setBounds({ x: 0, y: 0, width: 600, height: 400 });
    const { webContents: contents } = view;
    let asked: Asker | null = null;
    const takeNavigationAsked = () => {
      const was = asked;
      asked = null;
      return was;
    };
    const dialogs = yield* watchPageDialogs(contents, {
      changed: () => undefined,
      opensApp: () => false,
      askNavigation: (by) => {
        asked = by;
      },
      navigationAsked: () => asked,
      takeNavigationAsked,
      mintId: () => "",
    });
    yield* Effect.promise(() => contents.loadURL("about:blank"));
    contents.debugger.attach("1.3");
    const mainFrame = yield* Effect.promise(async () => {
      const { targetInfo } = await contents.debugger.sendCommand("Target.getTargetInfo");
      await contents.debugger.sendCommand("Page.enable");
      return String(targetInfo.targetId);
    });
    dialogs.mainFrame(mainFrame);
    const clock = yield* Layer.build(TestClock.layer());
    const watch = yield* watchSecureFirst({
      contents,
      mainFrame,
      dialogs,
      persons: () => true,
      allowed: () => false,
    }).pipe(Effect.provideContext(clock));
    contents.on("did-start-navigation", (details) => {
      if (details.isMainFrame && !details.isSameDocument) takeNavigationAsked();
    });
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        if (!contents.isDestroyed()) contents.close();
      }),
    );
    return {
      contents,
      go: (by: Asker, to: string) =>
        dialogs.go(by, to, () => void contents.loadURL(to).catch(() => undefined)),
      /** Lets the time `host` has to answer pass, and what comes of it begin, which first asks the same of the cache. */
      pass: (host: string) =>
        TestClock.adjust("10 seconds").pipe(
          Effect.provideContext(clock),
          Effect.andThen(usesHsts(pages, host)),
          Effect.andThen(usesHsts(pages, host)),
        ),
      bare: watch.bare,
      /** The page that came, or why none did, once either has. */
      end: Effect.callback<unknown>((resume) => {
        contents.once("did-navigate", (_event, url) => resume(Effect.succeed(url)));
        contents.on("did-fail-load", (_event, code, _error, url, isMainFrame) => {
          if (isMainFrame && code !== -3)
            resume(Effect.succeed({ url, code, unsecured: watch.unsecured(url) }));
        });
      }),
    };
  });
  type OpenPage = Effect.Success<typeof open>;

  const check = (
    name: string,
    run: (page: OpenPage) => Effect.Effect<unknown, never, Scope.Scope>,
  ) =>
    Effect.scoped(Effect.flatMap(open, run)).pipe(
      Effect.timeout("30 seconds"),
      Effect.match({ onSuccess: (end) => end, onFailure: (error) => String(error) }),
      Effect.tap((end) =>
        Effect.sync(() => process.stdout.write(`${encodeLine({ check: name, end })}\n`)),
      ),
    );
  /** The person signs in where `contents` asks, once `wait` is over. */
  const signsIn = ({ contents }: OpenPage, wait: Effect.Effect<unknown>) =>
    Effect.callback<(username: string, password: string) => void>((resume) => {
      contents.once("login", (event, _details, _info, answer) => {
        event.preventDefault();
        resume(Effect.succeed(answer));
      });
    }).pipe(
      Effect.tap(() => wait),
      Effect.map((answer) => answer(LOGIN.username, LOGIN.password)),
    );

  yield* check("signs in", (page) =>
    Effect.gen(function* () {
      page.go("person", "http://files.example.org/");
      yield* signsIn(page, page.pass("files.example.org"));
      return yield* page.end;
    }),
  );
  yield* check("signs in to the proxy", (page) =>
    Effect.gen(function* () {
      page.go("person", "http://behind.example.org/");
      yield* signsIn(page, page.pass("behind.example.org"));
      return yield* page.end;
    }),
  );
  yield* check("a worker answers", (page) =>
    Effect.gen(function* () {
      const { contents } = page;
      yield* Effect.callback<void>((resume) => {
        contents.on("page-title-updated", (_event, title) => {
          if (title === "ready") resume(Effect.void);
        });
        page.go("person", "https://worker.example.org/install");
      });
      page.go("person", "http://worker.example.org/page");
      const came = yield* page.end;
      let left = false;
      contents.once("did-start-navigation", () => {
        left = true;
      });
      yield* page.pass("worker.example.org");
      // Taken elsewhere, the page is asked something first: it has answered as many times over.
      for (let asked = 0; asked < 10; asked += 1)
        yield* Effect.promise(() => contents.mainFrame.executeJavaScript("0"));
      return { came, left };
    }),
  );
  for (const [name, by, url] of [
    ["typed, secure alone", "typed", "http://nas.example.com/"],
    ["typed, plain alone", "typed", "http://old.example.com/"],
    ["typed, a certificate of its own", "typed", "http://own.lan/"],
    ["typed, a certificate of its own alone", "typed", "http://vault.lan/"],
    ["typed, a certificate of its own at a port", "typed", "http://own.lan:8443/"],
    ["written plain", "person", "http://own.lan/"],
    ["public, plain alone", "typed", "http://plain.example.org/"],
  ] as const)
    yield* check(name, (page) =>
      Effect.suspend(() => {
        page.go(by, url);
        return page.end;
      }),
    );
  yield* check("typed, silent", (page) =>
    Effect.gen(function* () {
      yield* Effect.callback<void>((resume) => {
        proxy.once("connect", () => resume(Effect.void));
        page.go("typed", "http://silent.lan/");
      });
      yield* page.pass("silent.lan");
      return yield* page.end;
    }),
  );
  yield* check("typed, secure alone and tried again", (page) =>
    Effect.gen(function* () {
      const url = "http://late.lan/";
      page.go("typed", url);
      const first = yield* page.end;
      SECURE.add("late.lan");
      page.go(page.bare(url) ? "typed" : "person", url);
      return { first, again: yield* page.end };
    }),
  );
  yield* check("in clear", () => Effect.succeed(plain));
});

Effect.runFork(
  program.pipe(
    Effect.matchCause({
      onSuccess: () => app.exit(0),
      onFailure: (cause) => {
        process.stderr.write(`${String(cause)}\n`);
        app.exit(1);
      },
    }),
  ),
);
