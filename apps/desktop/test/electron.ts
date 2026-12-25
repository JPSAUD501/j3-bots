// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- Electron's package answers its executable's path only to require(), and a fake site is a plain node:http server.
import * as NodeHttp from "node:http";
import * as NodeModule from "node:module";
import {
  AppLinkUrl,
  BRIDGE_KEY,
  type BrowserBubble,
  bubbleFrameName,
  OpenResult,
  SCREEN_BAR_PATH,
  SCREEN_MARKS_PATH,
  TokenProtection,
} from "@j3-bots/desktop-bridge";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { _electron, type ElectronApplication, type Locator, type Page } from "playwright-core";
import { sandboxInstalled } from "../scripts/sandbox.ts";

// The development build as the desktop smoke and the every-surface check
// launch it: Electron's own executable on this app's folder, a fresh profile,
// and the page in English.
//
// The smoke runs its files one at a time (`--no-file-parallelism`): every app
// is on the one display Xvfb gives, where a window one app shows takes the
// keyboard's focus from every other app's windows. A tab
// being dragged then loses its pointer capture and goes back, and a check
// that drags one fails (seen on CI's runners).

/** How long one step may take before a check fails, a cold Electron start included. */
export const STEP = 30_000;

export const electronPath = (): string => {
  const path: unknown = NodeModule.createRequire(import.meta.url)("electron");
  if (typeof path !== "string") throw new Error("The electron package gave no executable path.");
  return path;
};

// Sandboxed where Chromium's setuid helper is installed, as CI installs it: Linux runners
// refuse the sandbox's user namespaces, and the browser's extensions run only sandboxed.
// Elsewhere, as in development, without it. The page's language follows the system's; the
// steps read English.
const SANDBOXED = sandboxInstalled(electronPath());

/**
 * Keeps Chromium's components, the Widevine CDM among them (decision 0177),
 * from being downloaded: each check starts on a fresh profile, where a tab
 * would first wait for the download. The check of protected video leaves it
 * out (`launch`).
 */
const NO_COMPONENTS = "--disable-component-update";

export const ARGS = [
  `${import.meta.dirname}/..`,
  ...(SANDBOXED ? [] : ["--no-sandbox"]),
  "--lang=en-US",
  NO_COMPONENTS,
];

/**
 * A fresh profile: Electron keeps userData under XDG_CONFIG_HOME on Linux. The
 * app's handler of its links, a desktop entry and the default it names, is
 * kept under the same folder, away from the session running the check. With
 * `programs`, that folder comes first on the path.
 */
export const environment = (profile: string, programs?: string) => ({
  ...process.env,
  XDG_CONFIG_HOME: profile,
  XDG_DATA_HOME: `${profile}/data`,
  LANGUAGE: "en_US",
  LC_ALL: "en_US.UTF-8",
  ...(programs === undefined ? {} : { PATH: [programs, process.env.PATH ?? ""].join(":") }),
});

/**
 * The app on `profile`, started with `args` after the app's own, such as a
 * link to the app; with `protectedMedia`, it downloads the Widevine CDM as
 * the app does; with `programs`, a folder whose programs it finds first on
 * the path, as a stand-in for one installed on the computer; with `home`, that
 * folder as the person's home.
 */
export const launch = (
  profile: string,
  args: ReadonlyArray<string> = [],
  options: {
    readonly protectedMedia?: boolean;
    readonly programs?: string;
    readonly home?: string;
  } = {},
) =>
  Effect.acquireRelease(
    Effect.promise(() =>
      _electron.launch({
        executablePath: electronPath(),
        args: [
          ...ARGS.filter((arg) => options.protectedMedia !== true || arg !== NO_COMPONENTS),
          ...args,
        ],
        // Playwright turns the sandbox off unless told it is there.
        chromiumSandbox: SANDBOXED,
        env: {
          ...environment(profile, options.programs),
          ...(options.home === undefined ? {} : { HOME: options.home }),
        },
        timeout: STEP,
      }),
    ),
    // A no-op once the check has closed it.
    (app: ElectronApplication) => Effect.promise(() => app.close()),
  );

/** The paths of the app's windows other than the main one. */
const OTHER_WINDOWS = new Set([
  "/quick",
  "/record",
  "/browser",
  SCREEN_BAR_PATH,
  SCREEN_MARKS_PATH,
]);

/**
 * The main window's page, once it has one. Not simply the first page: the
 * app's browser keeps pages of its own (its tabs and the probe of its
 * sign-ins), and quick access has a window of its own.
 */
export const mainWindow = (app: ElectronApplication) =>
  Effect.sync(() =>
    app.windows().find((page) => {
      const url = URL.parse(page.url());
      return url !== null && url.protocol === "j3bots-dev:" && !OTHER_WINDOWS.has(url.pathname);
    }),
  ).pipe(
    Effect.filterOrFail(
      (page): page is Page => page !== undefined,
      () => "not yet",
    ),
    Effect.retry(Schedule.spaced("100 millis")),
    Effect.timeout(STEP),
    Effect.orDie,
  );

/** Quick access's page, once it has one. */
export const quickAccessPage = (app: ElectronApplication) =>
  Effect.sync(() =>
    app.windows().find((page) => URL.parse(page.url())?.pathname === "/quick"),
  ).pipe(
    Effect.filterOrFail(
      (page): page is Page => page !== undefined,
      () => "not yet",
    ),
    Effect.retry(Schedule.spaced("100 millis")),
    Effect.timeout(STEP),
    Effect.orDie,
  );

/** Whether the quick access window shows. */
export const quickAccessShows = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().some(
      (window) =>
        URL.parse(window.webContents.getURL())?.pathname === "/quick" && window.isVisible(),
    ),
  );

/** Waits until quick access shows, or no longer does. */
export const quickAccessTo = (app: ElectronApplication, shows: boolean) =>
  Effect.promise(() => quickAccessShows(app)).pipe(
    Effect.repeat({ until: (now) => now === shows, schedule: Schedule.spaced("100 millis") }),
    Effect.timeout(STEP),
  );

/** The browser's own window's page, once it has one. */
const browserWindowOf = (app: ElectronApplication) =>
  Effect.sync(() =>
    app.windows().find((page) => URL.parse(page.url())?.pathname === "/browser"),
  ).pipe(
    Effect.filterOrFail(
      (page): page is Page => page !== undefined,
      () => "not yet",
    ),
    Effect.retry(Schedule.spaced("100 millis")),
    Effect.timeout(STEP),
    Effect.orDie,
  );

/**
 * A bubble of the browser's window, as its find box or a site's prompt: a
 * page of its own the window opened, which lies over the tab's in a view, and
 * which answers to the window's name for it.
 */
export const bubbleOf = (app: ElectronApplication, bubble: BrowserBubble) =>
  Effect.tryPromise({
    try: async () => {
      for (const page of app.windows()) {
        if (
          page.url() === "about:blank" &&
          (await page.evaluate(() => window.name)) === bubbleFrameName(bubble)
        ) {
          return page;
        }
      }
      return undefined;
    },
    // A page that closed as it was asked its name: look again.
    catch: () => "not yet",
  }).pipe(
    Effect.filterOrFail(
      (page): page is Page => page !== undefined,
      () => "not yet",
    ),
    Effect.retry(Schedule.spaced("100 millis")),
    Effect.timeout(STEP),
    Effect.orDie,
  );

/**
 * Opens the browser from the globe in the main window's sidebar, as the
 * person does, and answers the page of the browser's own window.
 */
export const openBrowser = (app: ElectronApplication, main: Page) =>
  Effect.promise(() =>
    main.getByRole("button", { name: "Open browser" }).click({ timeout: STEP }),
  ).pipe(Effect.andThen(browserWindowOf(app)));

/** A link to the development build, which takes `j3bots-dev:` links. */
export const linkTo = Schema.encodeSync(AppLinkUrl("j3bots-dev"));

/**
 * The list the app draws under a field (`autofillMenu.ts`), apart from the
 * other pages it draws over a tab, as a link's address at the foot of the page.
 */
export const isFieldList = (page: Page) =>
  page.url().startsWith("data:text/html") &&
  decodeURIComponent(page.url()).includes('role="listbox"');

/**
 * Clicks `row` of a list under a field (`isFieldList`) as the window system
 * gives the list a click: from the app's main process, into the list's view.
 * The click picks the row, and the list closes as it does, so nothing may
 * wait on the list to answer for the click. Playwright's own click waits for
 * the list to acknowledge the release, and fails when the list closed first.
 */
export const clickListRow = (app: ElectronApplication, row: Locator) =>
  Effect.promise(async () => {
    await row.waitFor({ timeout: STEP });
    const box = await row.boundingBox({ timeout: STEP });
    if (box === null) throw new Error("The list's row is not drawn.");
    const sent = await app.evaluate(
      ({ webContents }, { url, x, y }) => {
        const list = webContents.getAllWebContents().find((each) => each.getURL() === url);
        if (list === undefined) return false;
        // The view's own pixels: the page's, times the list's zoom.
        const zoom = list.getZoomFactor();
        const at = { x: Math.round(x * zoom), y: Math.round(y * zoom) };
        list.sendInputEvent({ type: "mouseMove", ...at });
        list.sendInputEvent({ type: "mouseDown", ...at, button: "left", clickCount: 1 });
        list.sendInputEvent({ type: "mouseUp", ...at, button: "left", clickCount: 1 });
        return true;
      },
      { url: row.page().url(), x: box.x + box.width / 2, y: box.y + box.height / 2 },
    );
    if (!sent) throw new Error("The list closed before its row was clicked.");
  });

/**
 * Clicks `target`, whose click closes its own window, as the window system
 * gives the window a click: from the app's main process, into the window's
 * page. Playwright's own click waits for the page to acknowledge the release,
 * and fails when the window closed first.
 */
export const clickClosingWindow = (app: ElectronApplication, target: Locator) =>
  Effect.promise(async () => {
    await target.waitFor({ timeout: STEP });
    const box = await target.boundingBox({ timeout: STEP });
    if (box === null) throw new Error("The window's control is not drawn.");
    const window = await app.browserWindow(target.page());
    await window.evaluate(
      ({ webContents }, { x, y }) => {
        // The window's own pixels: the page's, times its zoom.
        const zoom = webContents.getZoomFactor();
        const at = { x: Math.round(x * zoom), y: Math.round(y * zoom) };
        webContents.sendInputEvent({ type: "mouseMove", ...at });
        webContents.sendInputEvent({ type: "mouseDown", ...at, button: "left", clickCount: 1 });
        webContents.sendInputEvent({ type: "mouseUp", ...at, button: "left", clickCount: 1 });
      },
      { x: box.x + box.width / 2, y: box.y + box.height / 2 },
    );
  });

/**
 * Lets go, at `point` in its CSS pixels, of the pointer `page` holds, as the
 * window system gives the window the release: from the app's main process,
 * into the window's page. A drag that takes every tab of the window holding
 * the pointer into another window closes that window as it is let go, and
 * Playwright's own release waits for the page to acknowledge it, which a page
 * whose window closes meanwhile never does.
 */
export const releaseClosingWindow = (
  app: ElectronApplication,
  page: Page,
  point: { readonly x: number; readonly y: number },
) =>
  Effect.promise(async () => {
    const window = await app.browserWindow(page);
    await window.evaluate(({ webContents }, { x, y }) => {
      // The window's own pixels: the page's, times its zoom.
      const zoom = webContents.getZoomFactor();
      const at = { x: Math.round(x * zoom), y: Math.round(y * zoom) };
      webContents.sendInputEvent({ type: "mouseUp", ...at, button: "left", clickCount: 1 });
    }, point);
  });

/** The page's stored credential record, as JSON. */
export const storedCredential = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<unknown>((resolve, reject) => {
        const opening = indexedDB.open("j3-bots");
        opening.onerror = () => reject(opening.error);
        opening.onsuccess = () => {
          const read = opening.result
            .transaction("credentials")
            .objectStore("credentials")
            .get("device");
          read.onerror = () => reject(read.error);
          read.onsuccess = () => {
            opening.result.close();
            resolve(read.result);
          };
        };
      }),
  );

export const SealedRecord = Schema.fromJsonString(
  Schema.Struct({
    deviceId: Schema.String,
    server: Schema.String,
    sealed: Schema.String,
    protection: TokenProtection,
  }),
);

/** The device token `sealed` holds, opened through the page's bridge as the app opens it. */
export const openToken = (page: Page, sealed: string) =>
  Effect.promise(() =>
    page.evaluate(
      ({ key, sealed }) => {
        const bridge: unknown = Reflect.get(window, key);
        const open: unknown =
          typeof bridge === "object" && bridge !== null ? Reflect.get(bridge, "openToken") : null;
        return typeof open === "function" ? Promise.resolve(open(sealed)) : null;
      },
      { key: BRIDGE_KEY, sealed },
    ),
  ).pipe(
    Effect.map((answer) =>
      Schema.decodeUnknownOption(OpenResult)(answer).pipe(
        Option.flatMap((opened) =>
          opened._tag === "opened" ? Option.some(opened.token) : Option.none(),
        ),
      ),
    ),
  );

/** A file the fake site serves with a type of its own; a page is HTML. */
export interface FakeFile {
  readonly type: string;
  readonly body: string | Uint8Array;
  /** Headers besides its type, as a `Content-Security-Policy`. */
  readonly headers?: Readonly<Record<string, string>>;
  /** How long the site takes to answer with it, in ms. */
  readonly after?: number;
}

/**
 * A fake site on the loopback that answers `page` to every request, or the
 * page `page` gives for its path; answers its origin. Closed with the scope.
 */
export const fakeSite = (page: string | ((path: string) => string | FakeFile)) =>
  Effect.acquireRelease(
    Effect.callback<NodeHttp.Server>((resume) => {
      const server = NodeHttp.createServer((request, response) => {
        const served = typeof page === "string" ? page : page(request.url ?? "/");
        const file = typeof served === "string" ? { type: "text/html", body: served } : served;
        Effect.runFork(
          Effect.sync(() => {
            response.writeHead(200, { ...file.headers, "content-type": file.type }).end(file.body);
          }).pipe(Effect.delay(file.after ?? 0)),
        );
      });
      server.once("error", (cause) => resume(Effect.die(cause)));
      server.listen(0, "127.0.0.1", () => resume(Effect.succeed(server)));
    }),
    (server) =>
      Effect.callback<void>((resume) => {
        server.close(() => resume(Effect.void));
      }),
  ).pipe(
    Effect.flatMap((server) => {
      const address = server.address();
      return address === null || typeof address === "string"
        ? Effect.die("not an IP listener")
        : Effect.succeed(`http://127.0.0.1:${address.port}`);
    }),
  );

/**
 * A fake site on the loopback whose page links to a file that never finishes coming: the server
 * sends its first bytes and holds the rest. `dropped` says whether the app let go of it.
 */
export const slowFileSite = Effect.acquireRelease(
  Effect.callback<{ readonly server: NodeHttp.Server; readonly dropped: () => boolean }>(
    (resume) => {
      let dropped = false;
      const server = NodeHttp.createServer((request, response) => {
        if (request.url !== "/big.txt") {
          response
            .writeHead(200, { "content-type": "text/html" })
            .end(
              `<!doctype html><html><head><title>Fake Shop</title></head><body><a href="/big.txt" download>Big file</a></body></html>`,
            );
          return;
        }
        response.on("close", () => {
          dropped = true;
        });
        response.writeHead(200, { "content-type": "text/plain", "content-length": `${2 ** 30}` });
        response.write("x".repeat(1024));
      });
      server.once("error", (cause) => resume(Effect.die(cause)));
      server.listen(0, "127.0.0.1", () =>
        resume(Effect.succeed({ server, dropped: () => dropped })),
      );
    },
  ),
  ({ server }) =>
    Effect.callback<void>((resume) => {
      server.closeAllConnections();
      server.close(() => resume(Effect.void));
    }),
).pipe(
  Effect.flatMap(({ server, dropped }) => {
    const address = server.address();
    return address === null || typeof address === "string"
      ? Effect.die("not an IP listener")
      : Effect.succeed({ origin: `http://127.0.0.1:${address.port}`, dropped });
  }),
);

/**
 * Gives the keys to the tab whose address starts with `address`, as a click
 * in its page does, and presses `key` there with `held` (Ctrl unless said)
 * as the person's own keys come: through the input the browser's shortcuts
 * are read from.
 */
export const pressInPage = (
  app: ElectronApplication,
  address: string,
  key: string,
  held: ReadonlyArray<"control" | "alt" | "shift" | "meta"> = ["control"],
) =>
  Effect.promise(() =>
    app.evaluate(({ webContents }, address) => {
      const contents = webContents
        .getAllWebContents()
        .find((each) => each.getURL().startsWith(address));
      contents?.focus();
      return webContents.getFocusedWebContents()?.getURL() ?? "";
    }, address),
  ).pipe(
    Effect.filterOrFail(
      (focused) => focused.startsWith(address),
      () => "the page has not the keys",
    ),
    Effect.retry(Schedule.spaced("100 millis")),
    Effect.timeout(STEP),
    Effect.andThen(
      Effect.promise(() =>
        app.evaluate(
          ({ webContents }, { address, key, held }) => {
            const contents = webContents
              .getAllWebContents()
              .find((each) => each.getURL().startsWith(address));
            for (const type of ["keyDown", "keyUp"] as const) {
              contents?.sendInputEvent({ type, keyCode: key, modifiers: [...held] });
            }
          },
          { address, key, held },
        ),
      ),
    ),
  );

/** Pairs the app through the pairing link it was launched with, as the person does: Connect. */
export const pairFromLink = (page: Page) =>
  Effect.promise(async () => {
    await page.getByRole("heading", { name: "Connect to this server?" }).waitFor({ timeout: STEP });
    await page.getByRole("button", { name: "Connect", exact: true }).click();
  });
