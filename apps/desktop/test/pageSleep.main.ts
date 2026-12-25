// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- Electron's own main process, with no Effect platform around it.
import * as NodeHttp from "node:http";
import * as NodePath from "node:path";
import { pointerVerbs } from "@j3-bots/client-runtime/wording";
import { BrowserTabRef, DeviceId } from "@j3-bots/contracts";
import { createI18n } from "@j3-bots/i18n";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import {
  app,
  BaseWindow,
  BrowserWindow,
  session,
  type WebContents,
  webContents as allWebContents,
} from "electron";
import { type DesktopBrowser, makeDesktopBrowser } from "../src/browser/host.ts";
import { makePagePermissions } from "../src/browser/pagePermissions.ts";
import { servePageSleep } from "../src/browser/pageSleep.ts";
import { BROWSER_PARTITION } from "../src/browser/policy.ts";
import { makeMemoryBook } from "../src/browser/siteStore.ts";
import type { TabHistory } from "../src/browser/tabHistory.ts";

// A tab put to sleep and woken again (`sleep` and `wake` in src/browser/host.ts), in the desktop's
// browser alone: Electron on this file. The sites are answered here, so nothing goes to the
// network. What each case ends as goes to stdout, one JSON object a line (pageSleep.test.ts).

const profile = process.env["J3_CHECK_PROFILE"];
if (profile === undefined) throw new Error("The check gave no profile.");
app.setPath("userData", profile);
app.on("window-all-closed", () => undefined);

const SITE = "https://shop.test";
const PAGES: Readonly<Record<string, string>> = {
  // What the page's own first script finds kept, in its title; it keeps more as it is left.
  "/cart": `<script>
    document.title = "Cart " + (sessionStorage.getItem("cart") ?? "empty");
    addEventListener("beforeunload", () => {
      const cart = sessionStorage.getItem("cart");
      if (cart !== null) sessionStorage.setItem("cart", cart + ", saved");
    });
  </script>`,
  // A frame of another site, and one its page's script writes, as an editor does.
  "/forms": `<iframe src="https://forms.test/field"></iframe><iframe></iframe><script>
    const editor = document.querySelectorAll("iframe")[1].contentDocument;
    editor.open();
    editor.write("<!doctype html><textarea></textarea>");
    editor.close();
  </script>`,
  "/field": `<textarea></textarea>`,
  // An editor that draws what is pasted by itself, so its field hears of no input.
  "/editor": `<textarea></textarea><script>
    addEventListener("paste", (event) => event.preventDefault());
  </script>`,
  "/files": `<script>
    addEventListener("dragover", (event) => event.preventDefault());
    addEventListener("drop", (event) => event.preventDefault());
  </script>`,
  // As a terminal or a code editor, which takes the keys for itself.
  "/terminal": `<textarea></textarea><script>
    addEventListener("keydown", (event) => event.preventDefault());
  </script>`,
  "/watch": `<iframe src="https://films.test/film"></iframe>`,
  "/film": `<canvas></canvas><video muted></video><script>
    const canvas = document.querySelector("canvas");
    canvas.getContext("2d").fillRect(0, 0, 9, 9);
    document.querySelector("video").srcObject = canvas.captureStream();
  </script>`,
  "/sign-in": `<form method="post" action="/code"></form>`,
  "/wide": `<script>document.title = "Loaded at " + innerWidth</script>`,
  "/news": `<script>window.open("/offer")</script>`,
  "/ads": `<iframe src="https://ads.test/ad"></iframe>`,
  "/order": `<script>document.title = "Ordered " + confirm("Order it again?")</script>`,
};

const decodeChooser = Schema.decodeUnknownSync(Schema.Struct({ backendNodeId: Schema.Int }));
const encodeLine = Schema.encodeSync(
  Schema.fromJsonString(Schema.Struct({ check: Schema.String, end: Schema.Unknown })),
);
const check = <E, R>(name: string, end: Effect.Effect<unknown, E, R>) =>
  Effect.map(Effect.timeout(end, "60 seconds"), (end) => {
    process.stdout.write(`${encodeLine({ check: name, end })}\n`);
  });

/** Waits until `read` is true. */
const until = (read: () => boolean) =>
  Effect.gen(function* () {
    while (!read()) yield* Effect.sleep("20 millis");
  });

/** A site of this computer, over HTTP: its address. */
const served = (answer: NodeHttp.RequestListener) =>
  Effect.acquireRelease(
    Effect.callback<NodeHttp.Server>((resume) => {
      const server = NodeHttp.createServer(answer);
      server.listen(0, "127.0.0.1", () => resume(Effect.succeed(server)));
    }),
    (server) =>
      Effect.sync(() => {
        server.close();
        server.closeAllConnections();
      }),
  ).pipe(
    Effect.map((server) => {
      const address = server.address();
      if (address === null || typeof address === "string") throw new Error("The site has no port.");
      return `http://127.0.0.1:${address.port}`;
    }),
  );

/** One that asks for a sign-in before its page. */
const guarded = served((request, response) => {
  if (request.headers.authorization === undefined)
    response.writeHead(401, { "www-authenticate": 'Basic realm="Router"' }).end("refused");
  else response.writeHead(200, { "content-type": "text/html" }).end("<title>The router</title>");
});

/** One that has the browser forget what it keeps of it, by a redirect, as the person signs out. */
const signsOut = served((request, response) => {
  if (request.url === "/sign-out")
    response.writeHead(302, { location: "/", "clear-site-data": '"cookies", "storage"' }).end();
  else
    response
      .writeHead(200, { "content-type": "text/html" })
      .end(`<!doctype html><script>document.title = "Found " + sessionStorage.token</script>`);
});

const program = Effect.gen(function* () {
  yield* Effect.promise(() => app.whenReady());
  /**
   * The requests to a site that never answers. Electron ends the load of one no one could answer
   * any more, once its promise is collected (verified on Linux, Electron 44).
   */
  const unanswered: Array<(answer: Response) => void> = [];
  session.fromPartition(BROWSER_PARTITION).protocol.handle("https", (request) => {
    const { pathname } = new URL(request.url);
    if (pathname === "/down") return Response.error();
    if (pathname === "/hangs") return new Promise<Response>((answer) => unanswered.push(answer));
    if (pathname === "/nothing") return new Response(null, { status: 204 });
    if (pathname === "/file")
      return new Response("a file", { headers: { "content-disposition": "attachment" } });
    // A site whose sign-in page is down.
    if (pathname === "/moved")
      return new Response(null, { status: 302, headers: { location: `${SITE}/down` } });
    return new Response(`<!doctype html><title>${pathname}</title>${PAGES[pathname] ?? ""}`, {
      headers: { "content-type": "text/html" },
    });
  });
  const pageSleep = yield* servePageSleep({
    // Resolved: Chromium does not read a preload whose path has a `..` in it.
    preload: NodePath.join(import.meta.dirname, "../dist/pageSleep.cjs"),
  });
  /** Where each tab's page first went, as whoever hears it before its first load heard. */
  const firstLoads = new Map<BrowserTabRef, string>();
  /** The tabs a bot's download began in. */
  const botDownloads: Array<BrowserTabRef> = [];
  const browser: DesktopBrowser = yield* makeDesktopBrowser({
    pointerVerbs: () => pointerVerbs(createI18n("en")),
    iconNetwork: "loopback-too",
    permissions: makePagePermissions({
      shared: makeMemoryBook(),
      tabOf: (contents) => browser.tabOf(contents),
      askedIn: (ref) => browser.askedIn(ref),
      inSight: () => false,
      changed: () => undefined,
      toTab: () => undefined,
      appIcon: "",
    }),
    confirmCard: () => Effect.succeed(false),
    scratch: `${profile}/scratch`,
    downloads: {
      person: () => undefined,
      bot: (_item, tab) => {
        botDownloads.push(tab);
      },
      folder: () => profile,
      handedOver: () => undefined,
      privateEnded: () => undefined,
    },
    drawing: `${import.meta.dirname}/../../web/dist-presence/presence.js`,
    sessionReady: pageSleep.prepare,
    pageComing: ({ ref, contents }) =>
      contents.on("did-start-navigation", ({ url }) => {
        if (url !== "about:blank" && !firstLoads.has(ref)) firstLoads.set(ref, url);
      }),
    pageSleep,
  });
  const open = Effect.fn("open")(function* (path: string) {
    const tab = yield* browser.openForPerson({ url: `${SITE}${path}`, private: false });
    yield* until(() => tab.contents.getURL() === `${SITE}${path}` && !tab.contents.isLoading());
    return tab;
  });

  yield* check(
    "comes back as it was",
    Effect.gen(function* () {
      const tab = yield* open("/shelf");
      tab.go(`${SITE}/cart`, () => void tab.contents.loadURL(`${SITE}/cart`));
      yield* until(() => tab.contents.getTitle() === "Cart empty");
      yield* Effect.promise(() =>
        tab.contents.executeJavaScript(`
          sessionStorage.setItem("cart", "of two");
          for (let at = 0; at < 10; at += 1) history.pushState(null, "", "/cart?" + at);
        `),
      );
      const { contents } = tab;
      const pages = contents.navigationHistory.length();
      // Someone used it, so it is asked whether it may go, by a navigation; the app puts no tab
      // that loads to sleep.
      tab.dialogs.used();
      const slept = yield* browser.sleep(tab.ref, () => !contents.isLoading());
      const asleep = browser.asleep(tab.ref);
      yield* browser.wake(tab.ref);
      const back = browser.tab(tab.ref)?.contents;
      if (back === undefined) return "no page";
      yield* until(() => !back.isLoading());
      return {
        slept,
        pageGone: contents.isDestroyed(),
        shows: asleep?.url,
        title: back.getTitle(),
        everyPage: back.navigationHistory.length() === pages && pages > 10,
      };
    }),
  );
  /** Takes the tab `ref` from the site it is on to the cart of another: its title there. */
  const toCart = Effect.fn("toCart")(function* (ref: BrowserTabRef, site: string) {
    const tab = browser.tab(ref);
    if (tab === undefined) return "no page";
    const url = `${site}/cart`;
    tab.go(url, () => void tab.contents.loadURL(url));
    yield* until(() => tab.contents.getURL() === url && !tab.contents.isLoading());
    return tab.contents.getTitle();
  });
  yield* check(
    "gives back what each site it was on kept, unless it was cleared",
    Effect.gen(function* () {
      const host = yield* browser.hostFor(DeviceId.make("device-check"));
      const ends: Array<unknown> = [];
      for (const cleared of [false, true]) {
        const { ref, contents } = yield* open("/cart");
        yield* Effect.promise(() =>
          contents.executeJavaScript(`
            sessionStorage.setItem("cart", "of two");
            sessionStorage.setItem("key", "a name of the storage's own");
          `),
        );
        yield* toCart(ref, "https://pay.test");
        // Twice, as what still waits to be given back is kept too.
        const slept: Array<boolean> = [];
        for (let at = 0; at < 2; at += 1) {
          slept.push(yield* browser.sleep(ref, () => true));
          yield* browser.wake(ref);
        }
        if (cleared) yield* host.clearStorage({ origins: [SITE] });
        const title = yield* toCart(ref, SITE);
        const own = yield* Effect.promise(async (): Promise<unknown> =>
          browser.tab(ref)?.contents.executeJavaScript(`sessionStorage.getItem("key")`),
        );
        ends.push({ slept, title, own });
      }
      return ends;
    }),
  );
  yield* check(
    "forgets what a site has the browser forget while it sleeps",
    Effect.gen(function* () {
      const site = yield* signsOut;
      const at = Effect.fn("at")(function* (path: string) {
        const tab = yield* browser.openForPerson({ url: `${site}${path}`, private: false });
        yield* until(() => tab.contents.getTitle().startsWith("Found"));
        return tab;
      });
      const { ref, contents } = yield* at("/");
      yield* Effect.promise(() => contents.executeJavaScript(`sessionStorage.token = "Ana's"`));
      const titles: Array<string | undefined> = [];
      for (const path of ["/", "/sign-out"]) {
        yield* browser.sleep(ref, () => true);
        yield* at(path);
        yield* browser.wake(ref);
        yield* until(() => browser.tab(ref)?.contents.getTitle().startsWith("Found") === true);
        titles.push(browser.tab(ref)?.contents.getTitle());
      }
      return titles;
    }),
  );
  yield* check(
    "sleeps though a frame of it crashed",
    Effect.gen(function* () {
      const { ref, contents } = yield* open("/ads");
      const [frame] = contents.mainFrame.frames;
      if (frame === undefined || frame.osProcessId === contents.mainFrame.osProcessId)
        return "no frame of its own";
      process.kill(frame.osProcessId, "SIGKILL");
      yield* until(() => frame.isDestroyed());
      return yield* browser.sleep(ref, () => true);
    }),
  );
  yield* check(
    "a bot's step wakes it, a link's start or a list of tabs does not",
    Effect.gen(function* () {
      const { ref } = yield* open("/cart");
      const host = yield* browser.hostFor(DeviceId.make("device-check"));
      const hello = yield* host.hello;
      yield* browser.sleep(ref, () => true);
      yield* host.automation({ tab: ref, automated: true });
      yield* host
        .screencast({ tab: ref, maxWidth: 400, maxHeight: 400, quality: 50, still: true })
        .pipe(Stream.runDrain);
      const resting = browser.asleep(ref) !== undefined;
      const { title } = yield* host.snapshot({ tab: ref, includeImage: false });
      return { named: hello.tabs.some((each) => each.tab === ref), resting, title };
    }),
  );
  yield* check(
    "knows what is written in it, in every frame",
    Effect.gen(function* () {
      const untouched: Array<boolean> = [];
      // As a form a script draws has it: what was typed is its starting value too.
      const typed = `(() => {
        const field = document.querySelector("textarea");
        field.value = field.defaultValue = "a draft";
        field.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      })()`;
      const pasted = `document.querySelector("textarea").dispatchEvent(
        new ClipboardEvent("paste", { bubbles: true, composed: true, cancelable: true }),
      )`;
      for (const [path, frame, writes] of [
        ["/field", null, typed],
        ["/forms", 0, typed],
        ["/forms", 1, typed],
        ["/editor", null, pasted],
      ] as const) {
        const { contents, edited } = yield* open(path);
        untouched.push(!edited());
        const written = frame === null ? contents.mainFrame : contents.mainFrame.frames[frame];
        yield* Effect.promise(async () => {
          await written?.executeJavaScript(writes);
        });
        yield* until(edited);
      }
      return untouched;
    }),
  );
  /** Has the page of `contents` run `code`, as if the person had just used it. */
  const runs = (contents: WebContents, code: string) =>
    Effect.promise(() => contents.executeJavaScript(code, true));
  yield* check(
    "knows what no one would send it again",
    Effect.gen(function* () {
      const { contents, sent } = yield* open("/sign-in");
      const before = sent();
      yield* runs(contents, "document.forms[0].submit()");
      yield* until(() => contents.getTitle() === "/code" && !contents.isLoading());
      const code = sent();
      void contents.loadURL(`${SITE}/cart`);
      yield* until(() => contents.getURL() === `${SITE}/cart` && !contents.isLoading());
      return { before, code, after: sent() };
    }),
  );
  yield* check(
    "knows a page that may still speak to another",
    Effect.gen(function* () {
      const { ref, contents } = yield* open("/shelf");
      const alone = browser.heldByOpener(ref);
      yield* runs(contents, `void window.open("/cart?pop-up")`);
      const popup = () => browser.tabs().find((tab) => tab.contents.getURL().endsWith("?pop-up"));
      yield* until(() => popup() !== undefined);
      const opened = popup();
      if (opened === undefined) return "no pop-up";
      const both = [browser.heldByOpener(ref), browser.heldByOpener(opened.ref)];
      yield* browser.close(opened.ref);
      return { alone, both, after: browser.heldByOpener(ref) };
    }),
  );
  const window = new BaseWindow({ width: 800, height: 700 });
  const area = { x: 0, y: 0, width: 700, height: 600 };
  yield* check(
    "takes a file dropped on a page no one clicked for work of someone's",
    Effect.gen(function* () {
      const { ref, contents, edited, dialogs } = yield* open("/files");
      browser.show(ref, window, area);
      const before = edited() || dialogs.asksFirst();
      const data = { items: [{ mimeType: "text/plain", data: "a file" }], dragOperationsMask: 1 };
      for (const type of ["dragEnter", "dragOver", "drop"])
        yield* Effect.promise(() =>
          contents.debugger.sendCommand("Input.dispatchDragEvent", { type, x: 9, y: 9, data }),
        );
      yield* until(edited);
      return { before, asksFirst: dialogs.asksFirst() };
    }),
  );
  yield* check(
    "knows a key its page takes for itself, where one writes",
    Effect.gen(function* () {
      const { ref, contents, edited } = yield* open("/terminal");
      browser.show(ref, window, area);
      const press = Effect.promise(async () => {
        await contents.debugger.sendCommand("Input.dispatchKeyEvent", {
          type: "keyDown",
          key: "j",
          text: "j",
        });
        // The page is done with it.
        await contents.executeJavaScript("new Promise((done) => setTimeout(done))");
      });
      yield* press;
      const shortcut = edited();
      yield* runs(contents, `document.querySelector("textarea").focus()`);
      yield* press;
      yield* until(edited);
      return { shortcut };
    }),
  );
  yield* check(
    "knows what it still sends",
    Effect.gen(function* () {
      const { contents, sending } = yield* open("/shelf");
      const before = unanswered.length;
      // A page that waits for news sends nothing meanwhile.
      yield* runs(contents, `void fetch("/hangs", { method: "POST", body: "any news?" })`);
      yield* until(() => unanswered.length === before + 1);
      const waits = sending();
      yield* runs(
        contents,
        `void fetch("/hangs", { method: "POST", body: new Blob([new Uint8Array(100_000)]) })`,
      );
      yield* until(() => sending() && unanswered.length === before + 2);
      unanswered.at(-1)?.(new Response("taken"));
      yield* until(() => !sending());
      return { waits };
    }),
  );
  yield* check(
    "stays awake with a video in picture in picture, paused, in a frame",
    Effect.gen(function* () {
      const { ref, contents } = yield* open("/watch");
      browser.show(ref, window, area);
      const inFrame = (code: string) =>
        Effect.promise(async (): Promise<unknown> => {
          const [frame] = contents.mainFrame.frames;
          return frame?.executeJavaScript(code, true);
        });
      const paused = yield* inFrame(`(async () => {
        const video = document.querySelector("video");
        await video.play();
        await video.requestPictureInPicture();
        video.pause();
        return video.paused;
      })()`);
      const floating = yield* browser.sleep(ref, () => true);
      yield* inFrame("document.exitPictureInPicture()");
      return { paused, floating, after: yield* browser.sleep(ref, () => true) };
    }),
  );
  yield* check(
    "wakes at the size it had",
    Effect.gen(function* () {
      const { ref, contents } = yield* open("/wide");
      browser.show(ref, window, area);
      yield* until(() => contents.getURL() !== "");
      browser.hide(ref);
      yield* browser.sleep(ref, () => true);
      yield* browser.wake(ref);
      yield* until(() => browser.tab(ref)?.contents.getTitle().startsWith("Loaded") === true);
      return browser.tab(ref)?.contents.getTitle();
    }),
  );
  /** A tab of the last run, on `url`. */
  const ofLastRun = (name: string, url: string, history: TabHistory | null = null) => {
    const ref = BrowserTabRef.make(name);
    browser.restore({
      ref,
      url,
      history,
      icon: null,
      automated: false,
      muted: true,
      device: null,
    });
    return ref;
  };
  yield* check(
    "tells the server no content of an address",
    Effect.gen(function* () {
      const ref = ofLastRun("tab-of-data", "data:text/html,<p>a letter</p>");
      const host = yield* browser.hostFor(DeviceId.make("device-check"));
      const { tabs } = yield* host.hello;
      return tabs.find((each) => each.tab === ref)?.url;
    }),
  );
  /** A tab of the last run on `path`, with a page behind it and one ahead. */
  const between = (name: string, path: string) =>
    ofLastRun(name, `${SITE}${path}`, {
      pages: ["/shelf", path, "/cart"].map((each) => ({ url: `${SITE}${each}`, title: each })),
      index: 1,
    });
  yield* check(
    "of the last run, sleeps until it is used",
    Effect.gen(function* () {
      const ref = ofLastRun("tab-of-the-last-run", `${SITE}/cart`);
      const resting = browser.tab(ref) === undefined;
      yield* browser.wake(ref);
      const contents = browser.tab(ref)?.contents;
      return {
        resting,
        url: contents?.getURL(),
        heardFrom: firstLoads.get(ref),
        muted: contents?.isAudioMuted(),
        asleep: browser.asleep(ref) !== undefined,
      };
    }),
  );
  yield* check(
    "tells the server the page it woke on, however soon it loaded",
    Effect.gen(function* () {
      const host = yield* browser.hostFor(DeviceId.make("device-check"));
      yield* host.hello;
      const told = new Map<BrowserTabRef, string>();
      yield* host.events.pipe(
        Stream.runForEach((event) =>
          Effect.sync(() => {
            if (event.type === "tab.opened" || event.type === "tab.changed")
              told.set(event.page.tab, event.page.url);
          }),
        ),
        Effect.forkScoped,
      );
      const refs = Array.from({ length: 8 }, (_, at) => between(`tab-at-once-${at}`, "/cart"));
      for (const ref of refs) yield* browser.wake(ref);
      yield* until(() => refs.every((ref) => told.get(ref) === `${SITE}/cart`));
      return [...new Set(refs.map((ref) => told.get(ref)))];
    }),
  );
  yield* check(
    "says why its page failed as it woke",
    Effect.gen(function* () {
      const ref = ofLastRun("tab-of-a-site-down", `${SITE}/down`);
      yield* browser.wake(ref);
      const tab = browser.tab(ref);
      if (tab === undefined) return "no page";
      const { loadError } = yield* tab.driver.state;
      return { person: tab.failed()?.url, bot: loadError?.url };
    }),
  );
  yield* check(
    "shows what its page asks as it wakes",
    Effect.gen(function* () {
      const ref = ofLastRun("tab-of-an-order", `${SITE}/order`);
      yield* browser.wake(ref);
      const dialogs = browser.tab(ref)?.dialogs;
      yield* until(() => dialogs?.shown() != null);
      const asked = dialogs?.shown();
      dialogs?.answer(asked?.id ?? "", true);
      yield* until(() => browser.tab(ref)?.contents.getTitle() === "Ordered true");
      return asked?.message;
    }),
  );
  /** The addresses `ref` goes back and forward to, and the one it is on. */
  const pagesOf = (ref: BrowserTabRef) => {
    const at = browser.tab(ref)?.contents.navigationHistory;
    return at === undefined
      ? "asleep"
      : [at.getActiveIndex(), ...at.getAllEntries().map(({ url }) => url.replace(SITE, ""))];
  };
  yield* check(
    "takes the window its page opens as it wakes for a tab",
    Effect.gen(function* () {
      yield* browser.wake(ofLastRun("tab-of-the-news", `${SITE}/news`));
      const offer = () => browser.tabs().find((tab) => tab.contents.getURL() === `${SITE}/offer`);
      yield* until(() => offer() !== undefined);
      return BrowserWindow.getAllWindows().length;
    }),
  );
  yield* check(
    "sleeps on when it is stopped, or nothing comes",
    Effect.gen(function* () {
      const stopped = between("tab-stopped", "/hangs");
      const waking = yield* Effect.forkScoped(Effect.exit(browser.wake(stopped)));
      yield* until(() => firstLoads.has(stopped));
      browser.stopWaking(stopped);
      yield* Fiber.join(waking);
      const empty = between("tab-of-nothing", "/nothing");
      yield* Effect.exit(browser.wake(empty));
      const shows = [stopped, empty].map((ref) => browser.asleep(ref)?.url);
      // It goes on from there all the same.
      yield* browser.wake(stopped, { entry: 0 });
      return { shows, back: pagesOf(stopped) };
    }),
  );
  yield* check(
    "goes elsewhere before its site answers",
    Effect.gen(function* () {
      const before = new Set(allWebContents.getAllWebContents());
      const forward = between("tab-forward", "/hangs");
      yield* Effect.forkScoped(browser.wake(forward));
      yield* until(() => firstLoads.has(forward));
      // Changed again at once, before the first page is gone.
      yield* Effect.forkScoped(browser.wake(forward, { entry: 0 }));
      yield* Effect.yieldNow;
      yield* browser.wake(forward, { entry: 2 });
      const shown = browser.tab(forward)?.contents;
      yield* until(() =>
        allWebContents.getAllWebContents().every((each) => each === shown || before.has(each)),
      );
      const host = yield* browser.hostFor(DeviceId.make("device-check"));
      const sent = between("tab-sent", "/hangs");
      yield* host.emulate({
        tab: sent,
        view: { width: 400, height: 700, scale: 1, touch: false },
      });
      yield* until(() => firstLoads.has(sent));
      yield* host.navigate({ tab: sent, to: { kind: "url", url: `${SITE}/wide` } });
      yield* until(() => browser.tab(sent)?.contents.getTitle() === "Loaded at 400");
      return { forward: pagesOf(forward), sent: pagesOf(sent) };
    }),
  );
  yield* check(
    "answers a bot that takes it elsewhere as a tab that never slept",
    Effect.gen(function* () {
      const host = yield* browser.hostFor(DeviceId.make("device-check"));
      const answers = Effect.fn("answers")(function* (ref: BrowserTabRef, path: string) {
        const to = { kind: "url", url: `${SITE}${path}` } as const;
        // Only the site that never answers uses its time up.
        const timeout = path === "/hangs" ? { timeoutMs: 3_000 } : {};
        const answer = yield* host.navigate({ tab: ref, to, ...timeout }).pipe(
          Effect.map(({ url, loadError }) =>
            loadError === null ? url : `${loadError.url} failed`,
          ),
          Effect.catch(({ reason }) => Effect.succeed(reason)),
        );
        return answer.replace(SITE, "");
      });
      const ends = yield* Effect.forEach(
        ["/wide", "/down", "/nothing", "/file", "/hangs"],
        Effect.fn("sent")(function* (path) {
          const awake = yield* open("/cart");
          const asleep = between(`tab-sent-to${path.replace("/", "-")}`, "/cart");
          const answered = yield* Effect.all([answers(awake.ref, path), answers(asleep, path)], {
            concurrency: "unbounded",
          });
          // Both downloads are the bot's.
          if (path === "/file")
            yield* until(() => [awake.ref, asleep].every((ref) => botDownloads.includes(ref)));
          // The person stops one still on its way.
          browser.stopWaking(asleep);
          yield* until(() => (browser.asleep(asleep)?.waking ?? null) === null);
          const shows = browser.asleep(asleep)?.url.replace(SITE, "") ?? "awake";
          yield* browser.wake(asleep);
          return [path, { answered, shows, pages: pagesOf(asleep) }] as const;
        }),
        { concurrency: "unbounded" },
      );
      return Object.fromEntries(ends);
    }),
  );
  yield* check(
    "answers a bot whose way another takes the place of",
    Effect.gen(function* () {
      const host = yield* browser.hostFor(DeviceId.make("device-check"));
      const ref = between("tab-taken-from-a-bot", "/cart");
      const to = { kind: "url", url: `${SITE}/hangs` } as const;
      const answer = yield* Effect.forkScoped(host.navigate({ tab: ref, to, timeoutMs: 5_000 }));
      yield* until(() => firstLoads.has(ref));
      yield* Effect.forkScoped(Effect.exit(browser.wake(ref, { url: `${SITE}/hangs?person` })));
      const { url } = yield* Fiber.join(answer);
      browser.stopWaking(ref);
      return url;
    }),
  );
  yield* check(
    "goes back for a bot before its site answers",
    Effect.gen(function* () {
      const host = yield* browser.hostFor(DeviceId.make("device-check"));
      const ref = between("tab-of-a-bot-back", "/hangs");
      const { url } = yield* host.navigate({ tab: ref, to: { kind: "back" } });
      return { url, pages: pagesOf(ref) };
    }),
  );
  yield* check(
    "wakes with the pages it had, and no other",
    Effect.gen(function* () {
      const blank = { url: "about:blank", title: "" };
      const cart = { url: `${SITE}/cart`, title: "" };
      const ofTheApp = ofLastRun("tab-on-a-page-of-the-app", "", { pages: [blank], index: 0 });
      yield* browser.wake(ofTheApp);
      const newTab = ofLastRun("tab-that-began-new", cart.url, { pages: [blank, cart], index: 1 });
      yield* browser.wake(newTab, { entry: 0 });
      const home = between("tab-sent-home", "/hangs");
      yield* browser.wake(home, { url: "about:blank" });
      const moved = between("tab-of-a-site-moved", "/moved");
      yield* browser.wake(moved);
      // As many pages as Chromium keeps.
      const { ref, contents } = yield* open("/shelf");
      yield* runs(
        contents,
        `for (let at = 0; at < 60; at += 1) history.pushState(null, "", "?" + at)`,
      );
      yield* browser.sleep(ref, () => true);
      yield* browser.wake(ref, { url: `${SITE}/wide` });
      const [index, ...full] = pagesOf(ref);
      return {
        ofTheApp: pagesOf(ofTheApp),
        newTab: pagesOf(newTab),
        home: pagesOf(home),
        moved: pagesOf(moved),
        full: [full.length, index, ...full.slice(-2)],
      };
    }),
  );
  yield* check(
    "closed as it wakes, is not told as opened",
    Effect.gen(function* () {
      const ref = between("tab-closed-as-it-wakes", "/cart");
      const told: Array<string> = [];
      yield* browser.local.pipe(
        Stream.runForEach((event) =>
          Effect.sync(() => {
            if (event.type === "opened" && event.tab.ref === ref) told.push(event.type);
            if (event.type === "closed" && event.tab === ref) told.push(event.type);
          }),
        ),
        Effect.forkScoped,
      );
      yield* Effect.forkScoped(Effect.exit(browser.wake(ref)));
      while (browser.tab(ref) === undefined)
        yield* Effect.promise(() => new Promise((next) => setImmediate(next)));
      yield* browser.close(ref);
      yield* until(() => told.includes("closed"));
      // What was still to be told of it comes with the page's state, which is gone by now.
      yield* Effect.sleep("1 second");
      return told;
    }),
  );
  yield* check(
    "asks for a sign-in as it wakes",
    Effect.gen(function* () {
      const ref = ofLastRun("tab-of-a-router", `${yield* guarded}/`);
      const waking = yield* Effect.forkScoped(browser.wake(ref));
      yield* until(() => browser.signIn(ref) !== null);
      const asked = browser.signIn(ref);
      browser.answerSignIn(ref, asked?.id ?? "", { username: "ana", password: "of the router" });
      yield* Fiber.join(waking);
      yield* until(() => browser.tab(ref)?.contents.getTitle() === "The router");
      return asked?._tag;
    }),
  );
  // The last: the system's own window to pick a file stays open.
  yield* check(
    "knows a file picked for it, in a field a frame never shows",
    Effect.gen(function* () {
      const { contents, edited } = yield* open("/forms");
      const choosers: Array<{ readonly backendNodeId: number; readonly session: string }> = [];
      contents.debugger.on("message", (_event, method, params, session) => {
        if (method === "Page.fileChooserOpened")
          choosers.push({ ...decodeChooser(params), session });
      });
      yield* Effect.promise(async () => {
        await contents.mainFrame.frames[0]?.executeJavaScript(
          `Object.assign(document.createElement("input"), { type: "file" }).click()`,
          true,
        );
      });
      yield* until(() => choosers.length > 0);
      const [{ backendNodeId, session } = { backendNodeId: 0, session: "" }] = choosers;
      const before = edited();
      // Another file each time, as the first may come before the page is listened to.
      for (let at = 0; !edited(); at += 1) {
        const files = [at % 2 === 0 ? import.meta.filename : process.execPath];
        yield* Effect.promise(() =>
          contents.debugger.sendCommand("DOM.setFileInputFiles", { files, backendNodeId }, session),
        );
        yield* Effect.sleep("20 millis");
      }
      return { before };
    }),
  );
}).pipe(Effect.scoped);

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
