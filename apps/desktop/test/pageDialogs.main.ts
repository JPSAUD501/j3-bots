// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import { app, BaseWindow, session, WebContentsView } from "electron";
import {
  type Asker,
  type PageDialogs,
  serveLeaving,
  watchPageDialogs,
} from "../src/browser/pageDialogs.ts";

// What a tab's page asks before it is left (src/browser/pageDialogs.ts), alone: Electron on this
// file, each case on a page of its own, used by a click, with the debugger attached as a tab's
// is. The site is answered here, so nothing goes to the network. What each case ends as goes to
// stdout, one JSON object a line (pageDialogs.test.ts).

const profile = process.env["J3_CHECK_PROFILE"];
if (profile === undefined) throw new Error("The check gave no profile.");
app.setPath("userData", profile);
app.on("window-all-closed", () => undefined);

const SITE = "https://shop.test";
const OBJECTS = `addEventListener("beforeunload", (event) => event.preventDefault());`;
const PAGES: Readonly<Record<string, string>> = {
  "/draft": `<script>${OBJECTS}</script>`,
  "/floods": `<script>addEventListener("beforeunload", (event) => {
    event.preventDefault();
    setTimeout(() => { for (;;) alert("again"); }, 50);
  });</script>`,
  "/diverts": `<script>addEventListener("beforeunload", (event) => {
    event.preventDefault();
    setInterval(() => { location.href = "/elsewhere"; }, 100);
  }, { once: true }); ${OBJECTS}</script>`,
  // Its check takes a while, and meanwhile a frame of another site begins to load.
  "/widget": `<script>addEventListener("beforeunload", (event) => {
    frames[0].postMessage("go", "*");
    for (const until = Date.now() + 600; Date.now() < until; );
    event.preventDefault();
  });</script><iframe src="https://ads.test/ad"></iframe>`,
  "/ad": `<script>onmessage = () => { location.href = "/ad?next"; };</script>`,
  "/rewrites": `<script>addEventListener("beforeunload", (event) => {
    history.replaceState(null, "", "/rewrites?left");
    event.preventDefault();
  });</script>`,
  "/form": `<form method="post" action="/slow"></form><script>${OBJECTS}</script>`,
  "/endless": `<img src="/never">`,
  "/speaks": `<script>alert("Welcome")</script>`,
  "/sandbox": `<iframe sandbox="allow-scripts allow-modals" src="/says"></iframe>`,
  "/says": `<script>setTimeout(() => alert("You won"), 300);</script>`,
};

const encodeLine = Schema.encodeSync(
  Schema.fromJsonString(Schema.Struct({ check: Schema.String, end: Schema.Unknown })),
);

const program = Effect.gen(function* () {
  yield* Effect.promise(() => app.whenReady());
  const runPromise = Effect.runPromiseWith(yield* Effect.context());
  const pages = session.fromPartition("page-dialogs-check");
  serveLeaving(pages);
  pages.protocol.handle("https", async (request) => {
    const { pathname } = new URL(request.url);
    if (pathname === "/slow") await runPromise(Effect.sleep("2 seconds"));
    if (pathname === "/never") return new Response(new ReadableStream());
    if (pathname === "/file")
      return new Response("file", { headers: { "content-disposition": "attachment" } });
    return new Response(
      `<!doctype html><title>${pathname}</title><p>${pathname}</p>${PAGES[pathname] ?? ""}`,
      {
        headers: { "content-type": "text/html" },
      },
    );
  });
  pages.on("will-download", (event) => event.preventDefault());
  const window = new BaseWindow({ width: 600, height: 400 });

  type OpenPage = Effect.Success<ReturnType<typeof open>>;
  /** A page of the site at `path`, which someone used, and what it asks. */
  const open = Effect.fn("open")(function* (path: string) {
    const view = new WebContentsView({
      webPreferences: { session: pages, sandbox: true, contextIsolation: true },
    });
    window.contentView.addChildView(view);
    view.setBounds({ x: 0, y: 0, width: 600, height: 400 });
    const { webContents: contents } = view;
    let asked: Asker | null = null;
    let ids = 0;
    const takeNavigationAsked = () => {
      const was = asked;
      asked = null;
      return was;
    };
    const dialogs: PageDialogs = yield* watchPageDialogs(contents, {
      changed: () => undefined,
      opensApp: () => false,
      askNavigation: (by) => {
        asked = by;
      },
      navigationAsked: () => asked,
      takeNavigationAsked,
      mintId: () => String(++ids),
    });
    contents.on("did-start-navigation", (details) => {
      if (details.isMainFrame && !details.isSameDocument) takeNavigationAsked();
    });
    yield* Effect.promise(() => contents.loadURL(`${SITE}${path}`));
    contents.debugger.attach("1.3");
    yield* Effect.promise(async () => {
      const { targetInfo } = await contents.debugger.sendCommand("Target.getTargetInfo");
      dialogs.mainFrame(targetInfo.targetId);
      await contents.debugger.sendCommand("Page.enable");
    });
    contents.focus();
    const at = { x: 300, y: 300, button: "left", clickCount: 1 } as const;
    // Again until it is taken: a page takes none before it is drawn.
    yield* until(() => {
      contents.sendInputEvent({ type: "mouseDown", ...at });
      contents.sendInputEvent({ type: "mouseUp", ...at });
      return contents.executeJavaScript("navigator.userActivation.hasBeenActive").then(Boolean);
    });
    dialogs.used();
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        if (!contents.isDestroyed()) contents.close();
      }),
    );
    return {
      contents,
      dialogs,
      /** Has the page go somewhere by `start`, as the person asked. */
      ask: (start: () => void) => dialogs.go("person", null, start),
      go: (to: string) =>
        dialogs.go(
          "person",
          `${SITE}${to}`,
          () => void contents.loadURL(`${SITE}${to}`).catch(() => undefined),
        ),
      // In its frame: asked of the contents, it would wait for the page to finish loading.
      run: (code: string) => void contents.mainFrame.executeJavaScript(code).catch(() => undefined),
      /** Waits for what the page asks. */
      shown: until(() => Promise.resolve(dialogs.shown())),
      /** Waits for the page at `path`. */
      at: (path: string) =>
        until(() => Promise.resolve(!contents.isLoading() && contents.getURL() === SITE + path)),
      /** Waits for the page's next document. */
      next: Effect.callback<void>((resume) => {
        contents.once("did-navigate", () => resume(Effect.void));
      }),
      path: () => (contents.isDestroyed() ? null : contents.getURL().slice(SITE.length)),
    };
  });

  const check = (name: string, run: Effect.Effect<unknown, never, Scope.Scope>) =>
    Effect.scoped(run).pipe(
      Effect.timeout("15 seconds"),
      Effect.match({ onSuccess: (end) => end, onFailure: (error) => String(error) }),
      Effect.tap((end) =>
        Effect.sync(() => process.stdout.write(`${encodeLine({ check: name, end })}\n`)),
      ),
    );

  yield* check(
    "floods",
    Effect.gen(function* () {
      const { dialogs, shown } = yield* open("/floods");
      const closes = yield* Effect.forkScoped(dialogs.mayClose(() => undefined));
      yield* shown;
      yield* Effect.sleep("500 millis");
      const kinds = [dialogs.shown()?.kind];
      let again = false;
      yield* Effect.forkScoped(
        dialogs.mayClose(() => {
          again = true;
        }),
      );
      yield* Effect.sleep("100 millis");
      const now = dialogs.shown();
      kinds.push(now?.kind);
      dialogs.answer(now?.id ?? "", true);
      return { kinds, again, closes: yield* Fiber.join(closes) };
    }),
  );
  yield* check(
    "diverts",
    Effect.gen(function* () {
      const { dialogs, shown, go, at } = yield* open("/diverts");
      go("/bank");
      const { id } = yield* shown;
      yield* Effect.sleep("500 millis");
      dialogs.answer(id, true);
      yield* at("/bank");
      return "/bank";
    }),
  );
  yield* check(
    "alerts",
    Effect.gen(function* () {
      const { run, shown, go, at } = yield* open("/plain");
      run(`for (;;) alert("hey")`);
      const { message } = yield* shown;
      go("/bank");
      yield* at("/bank");
      return message;
    }),
  );
  yield* check(
    "hangs with nothing to ask",
    Effect.gen(function* () {
      const { run, go, at } = yield* open("/plain");
      run("setTimeout(() => { for (;;); }, 0)");
      yield* Effect.sleep("300 millis");
      go("/bank");
      yield* at("/bank");
      return "/bank";
    }),
  );
  for (const [name, start] of [
    ["reload", ({ contents }) => contents.reload()],
    ["address", ({ contents }) => void contents.loadURL(`${SITE}/bank`).catch(() => undefined)],
  ] satisfies ReadonlyArray<
    readonly [string, (page: { readonly contents: Electron.WebContents }) => void]
  >)
    yield* check(
      `hangs, ${name}`,
      Effect.gen(function* () {
        const page = yield* open("/draft");
        page.run("setTimeout(() => { for (;;); }, 0)");
        yield* Effect.sleep("300 millis");
        page.ask(() => start(page));
        const { id, kind } = yield* page.shown;
        page.dialogs.answer(id, true);
        yield* page.next;
        return { kind, path: page.path() };
      }),
    );
  for (const [name, start] of [
    ["reload", ({ ask, contents }) => ask(() => contents.reload())],
    ["address", ({ go }) => go("/bank")],
    ["link", ({ run }) => run("location.href = '/bank'")],
  ] satisfies ReadonlyArray<readonly [string, (page: OpenPage) => void]>)
    yield* check(
      `rewrites its address, ${name}`,
      Effect.gen(function* () {
        const page = yield* open("/rewrites");
        start(page);
        const { id, kind } = yield* page.shown;
        page.dialogs.answer(id, true);
        yield* page.next;
        return { kind, path: page.path() };
      }),
    );
  yield* check(
    "rewrites its address, reloaded all the same",
    Effect.gen(function* () {
      const { dialogs, next } = yield* open("/rewrites");
      dialogs.reload();
      yield* next;
      return dialogs.shown();
    }),
  );
  yield* check(
    "sends a form",
    Effect.gen(function* () {
      const { dialogs, run, shown, at } = yield* open("/form");
      run("document.forms[0].submit()");
      yield* Effect.sleep("300 millis");
      const holds = yield* dialogs.holdsWork;
      const closes = yield* Effect.forkScoped(dialogs.mayClose(() => undefined));
      const { id } = yield* shown;
      dialogs.answer(id, false);
      const may = yield* Fiber.join(closes);
      yield* at("/slow");
      return { holds, may };
    }),
  );
  yield* check(
    "goes to a file, still loading",
    Effect.gen(function* () {
      const { run, go, next, shown } = yield* open("/plain");
      go("/endless");
      yield* next;
      go("/file");
      yield* Effect.sleep("2 seconds");
      run("confirm('Again?')");
      return (yield* shown).message;
    }),
  );
  yield* check(
    "is busy",
    Effect.gen(function* () {
      const { dialogs, run, go, at } = yield* open("/plain");
      run("setTimeout(() => { for (const until = Date.now() + 1500; Date.now() < until; ); }, 0)");
      yield* Effect.sleep("300 millis");
      go("/bank");
      const heading = dialogs.heading()?.to;
      yield* at("/bank");
      return { heading, after: dialogs.heading() };
    }),
  );
  for (const between of [0, 300])
    yield* check(
      `back twice, ${between} ms apart`,
      Effect.gen(function* () {
        const { contents, ask, go, at } = yield* open("/plain");
        go("/slow");
        yield* at("/slow");
        go("/bank");
        yield* at("/bank");
        const back = () => ask(() => contents.navigationHistory.goBack());
        back();
        yield* Effect.sleep(between);
        back();
        yield* at("/plain");
        return "/plain";
      }),
    );
  yield* check(
    "hangs, asked again and again",
    Effect.gen(function* () {
      const { run, go, next, path } = yield* open("/plain");
      run("setTimeout(() => { for (;;); }, 0)");
      yield* Effect.sleep("300 millis");
      yield* Effect.forkScoped(
        Effect.forever(
          Effect.andThen(
            Effect.sync(() => go("/bank")),
            Effect.sleep("500 millis"),
          ),
        ),
      );
      yield* next;
      return path();
    }),
  );
  yield* check(
    "hangs, stopped",
    Effect.gen(function* () {
      const { dialogs, run } = yield* open("/plain");
      run("setTimeout(() => { for (;;); }, 0)");
      yield* Effect.sleep("300 millis");
      const dropped = Effect.callback<string>((resume) => {
        dialogs.go(
          "person",
          null,
          () => resume(Effect.succeed("begun")),
          () => resume(Effect.succeed("dropped")),
        );
        dialogs.stop();
      });
      return { told: yield* dropped, heading: dialogs.heading() };
    }),
  );
  yield* check(
    "speaks as it opens",
    Effect.map(open("/speaks"), ({ path }) => path()),
  );
  yield* check(
    "closes itself",
    Effect.gen(function* () {
      const { contents, dialogs, run, shown } = yield* open("/draft");
      run("window.close()");
      const { id, kind } = yield* shown;
      dialogs.answer(id, true);
      yield* until(() => Promise.resolve(contents.isDestroyed()));
      return kind;
    }),
  );
  yield* check(
    "a frame loads",
    Effect.gen(function* () {
      const { dialogs, shown } = yield* open("/widget");
      yield* Effect.sleep("300 millis");
      const closes = yield* Effect.forkScoped(dialogs.mayClose(() => undefined));
      const { id } = yield* shown;
      dialogs.answer(id, false);
      return yield* Fiber.join(closes);
    }),
  );
  yield* check(
    "a sandboxed frame speaks",
    Effect.gen(function* () {
      const { shown } = yield* open("/sandbox");
      const { kind, site, embedded } = yield* shown;
      return { kind, site, embedded };
    }),
  );
  yield* check(
    "was on its way",
    Effect.gen(function* () {
      const { dialogs, run, at } = yield* open("/plain");
      run("location.href = '/slow'");
      yield* Effect.sleep("300 millis");
      const may = yield* dialogs.mayClose(() => undefined);
      dialogs.stays();
      yield* at("/slow");
      return may;
    }),
  );
  yield* check(
    "another address, on its way",
    Effect.gen(function* () {
      const { go, at } = yield* open("/plain");
      go("/slow");
      yield* Effect.sleep("300 millis");
      const asked = performance.now();
      go("/bank");
      yield* at("/bank");
      return performance.now() - asked < 1_000;
    }),
  );
  yield* check(
    "goes elsewhere instead",
    Effect.gen(function* () {
      const { dialogs, shown, go } = yield* open("/draft");
      const closes = yield* Effect.forkScoped(dialogs.mayClose(() => undefined));
      yield* shown;
      go("/bank");
      const may = yield* Fiber.join(closes);
      yield* until(() => Promise.resolve(dialogs.shown()));
      return may;
    }),
  );
  yield* check(
    "asked with no one there",
    Effect.gen(function* () {
      const draft = yield* open("/draft");
      const holds = yield* draft.dialogs.holdsWork;
      const plain = yield* open("/plain");
      const hung = yield* open("/draft");
      hung.run("setTimeout(() => { for (;;); }, 0)");
      yield* Effect.sleep("300 millis");
      return {
        draft: holds,
        hung: yield* hung.dialogs.holdsWork,
        shown: draft.dialogs.shown(),
        plain: yield* plain.dialogs.holdsWork,
        stillAsks: plain.dialogs.asksFirst(),
      };
    }),
  );
});

/** Waits until `read` answers something, and gives it. */
const until = <A>(read: () => Promise<A | null | undefined | false>) =>
  Effect.gen(function* () {
    for (;;) {
      const now = yield* Effect.promise(read);
      if (now !== null && now !== undefined && now !== false) return now;
      yield* Effect.sleep("20 millis");
    }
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
