// SPDX-License-Identifier: AGPL-3.0-or-later
import { serveHostOnSocket } from "@j3-bots/browser";
import { pointerVerbs } from "@j3-bots/client-runtime/wording";
import { BotId, type BrowserTabRef, DeviceId, HTTP_PATHS } from "@j3-bots/contracts";
import { createI18n } from "@j3-bots/i18n";
import type { DesktopTab } from "../src/browser/tab.ts";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";
import { app, BaseWindow, net, WebContentsView } from "electron";
import { makeDesktopBrowser, setBrowserSwitches } from "../src/browser/host.ts";
import { makePagePermissions } from "../src/browser/pagePermissions.ts";
import { makeMemoryBook } from "../src/browser/siteStore.ts";
import { linkToServer } from "../src/browser/link.ts";

// The desktop's browser alone, as the host check runs it: Electron on this
// file, with no window of the app, linked to the server the check plays at
// `J3_CHECK_SERVER`, its profile and scratch folder in `J3_CHECK_FOLDER`. A
// tab the server opens at `/presence` is shown in a window of its own, with a
// bot on it, as the app's page would say: its page draws the bot's pointer.
// One at `/aside` has the bot on it too, and no window shows it.
// As that page's title asks ("Look"), what the window shows of it goes to the
// server at `/seen`, as the person sees it. With `J3_CHECK_NO_WINDOW`, it runs as
// on Wayland while no window of the app is on the person's screen.
// A tab at `/hands` is shown too, and the check's main plays the person on it
// as its title asks ("Person: go", or "Person: " with a button and the id of
// what to press): it tells the server at `/hand` whose hand each visit there,
// and each tab its pages open, was in, as the app's history and tabs take it.

const server = process.env["J3_CHECK_SERVER"];
const folder = process.env["J3_CHECK_FOLDER"];
if (server === undefined || folder === undefined)
  throw new Error("The host check gave no server or folder.");
const noWindow = process.env["J3_CHECK_NO_WINDOW"] !== undefined;
app.setPath("userData", `${folder}/profile`);
setBrowserSwitches();
app.setPath("downloads", `${folder}/downloads`);
// The browser lives on with no window open.
app.on("window-all-closed", () => undefined);

/** What the check's main tells the server of whose hand, as `/hand` takes it. */
type Hand =
  | { readonly kind: "visit"; readonly url: string; readonly byBot: boolean }
  | { readonly kind: "opened"; readonly background: boolean };
const handBody = (hand: Hand) => JSON.stringify(hand);

const program = Effect.gen(function* () {
  const run = Effect.runForkWith(yield* Effect.context<never>());
  // No window shows the person a site's prompt: what a page asks is refused, unless it needs no asking.
  const permissions = makePagePermissions({
    shared: makeMemoryBook(),
    tabOf: (contents) => browser.tabOf(contents),
    askedIn: (ref) => browser.askedIn(ref),
    inSight: () => false,
    changed: () => undefined,
    toTab: () => undefined,
    appIcon: "",
  });
  const browser = yield* makeDesktopBrowser({
    ...(noWindow ? { onScreen: () => [] } : {}),
    pointerVerbs: () => pointerVerbs(createI18n("en")),
    // The check's fake sites are on the loopback, which no icon is fetched from otherwise.
    iconNetwork: "loopback-too",
    permissions,
    // No check here fills a card.
    confirmCard: () => Effect.succeed(false),
    scratch: `${folder}/scratch`,
    // The person's download goes to the check's downloads folder, by its name, as the app's does.
    downloads: {
      person: (item) => item.setSavePath(`${app.getPath("downloads")}/${item.getFilename()}`),
      bot: () => undefined,
      folder: () => app.getPath("downloads"),
      handedOver: () => undefined,
      privateEnded: () => undefined,
    },
    // The web client's build, which the check builds first.
    drawing: `${import.meta.dirname}/../../web/dist-presence/presence.js`,
  });
  const screen = yield* Effect.acquireRelease(
    Effect.sync(() => new BaseWindow({ width: 800, height: 600 })),
    (window) => Effect.sync(() => window.destroy()),
  );
  const look = Effect.gen(function* () {
    const view = screen.contentView.children.find(
      (child): child is WebContentsView => child instanceof WebContentsView,
    );
    if (view === undefined) return yield* Effect.die("The window shows no tab.");
    const image = yield* Effect.promise(() => view.webContents.capturePage());
    yield* Effect.promise(() =>
      net.fetch(`${server}/seen`, { method: "POST", body: Uint8Array.from(image.toPNG()) }),
    );
  });
  /** The tabs the bot is on. */
  const botOn = new Set<BrowserTabRef>();
  const withBot = (tab: BrowserTabRef) =>
    Effect.suspend(() => {
      botOn.add(tab);
      return browser.presence(
        [...botOn].map((tab) => ({
          tab,
          bots: [
            {
              id: BotId.make("bot-check"),
              profile: { name: "Pointer Check", avatar: { shape: "dome", color: "cobalt" } },
            },
          ],
          held: false,
        })),
      );
    });
  const tell = (hand: Hand) =>
    Effect.promise(() =>
      net.fetch(`${server}/hand`, { method: "POST", body: handBody(hand) }),
    ).pipe(Effect.asVoid);
  const onHands = (url: string) => URL.parse(url)?.pathname.startsWith("/hands") === true;
  /** Whose hand each visit to the hands page was in, as the app's history labels it. */
  const watchVisits = (tab: DesktopTab) =>
    tab.contents.on("did-navigate", (_event, url) => {
      if (onHands(url)) run(tell({ kind: "visit", url, byBot: tab.botLed() }));
    });
  /** The person's press of `id`'s element in `tab`'s page, as their pointer would. */
  const pressAsPerson = (tab: DesktopTab, id: string, button: "left" | "middle") =>
    Effect.gen(function* () {
      const box = yield* Effect.promise((): Promise<unknown> =>
        tab.contents.executeJavaScript(
          // Once the page has painted twice: a press on a page not yet drawn is dropped.
          `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => {
            const b = document.getElementById("${id}").getBoundingClientRect();
            resolve([b.x + b.width / 2, b.y + b.height / 2]);
          })))`,
        ),
      );
      if (!Array.isArray(box)) return;
      const [x, y] = box.map(Number);
      if (x === undefined || y === undefined) return;
      tab.contents.sendInputEvent({ type: "mouseMove", x, y });
      for (const type of ["mouseDown", "mouseUp"] as const) {
        tab.contents.sendInputEvent({ type, x, y, button, clickCount: 1 });
      }
    });
  /** What the hands page's title asks of the person, done once per title. */
  let asked = "";
  const person = (tab: DesktopTab, url: string, title: string) =>
    Effect.gen(function* () {
      if (!title.startsWith("Person: ") || title === asked) return;
      asked = title;
      const [what = "", id = ""] = title.slice("Person: ".length).split(" ");
      if (!/^\w*$/.test(id)) return;
      if (what === "go") {
        yield* browser.personUsed(tab.ref);
        tab.contents.loadURL(new URL("/hands?typed", url).href).catch(() => undefined);
        return;
      }
      yield* pressAsPerson(tab, id, what === "middle" ? "middle" : "left");
    });
  yield* browser.local.pipe(
    Stream.runForEach((event) => {
      if (event.type === "opened" && !event.tab.private) {
        const { tab, opener, background } = event;
        watchVisits(tab);
        const from = opener === null ? undefined : browser.tab(opener);
        if (from !== undefined && onHands(from.contents.getURL())) {
          return tell({ kind: "opened", background });
        }
        return Effect.void;
      }
      if (event.type !== "changed" || event.tab.private) return Effect.void;
      if (onHands(event.page.url) && event.tab.contents.getURL() === event.page.url) {
        browser.show(event.tab.ref, screen, { x: 0, y: 0, width: 800, height: 600 });
        return person(event.tab, event.page.url, event.page.title);
      }
      const path = URL.parse(event.page.url)?.pathname;
      if (path === "/aside") return withBot(event.tab.ref);
      if (path !== "/presence") return Effect.void;
      if (event.page.title === "Look") return look;
      return Effect.andThen(
        Effect.sync(() =>
          browser.show(event.tab.ref, screen, { x: 0, y: 0, width: 800, height: 600 }),
        ),
        withBot(event.tab.ref),
      );
    }),
    Effect.forkScoped,
  );
  // A private tab of the person's, which the server must never hear of.
  yield* browser.openForPerson({ url: `${server}/`, private: true });
  yield* linkToServer({
    origin: server,
    path: HTTP_PATHS.browserHost,
    token: Redacted.make("device-token-of-the-check"),
    serve: (socket) =>
      Effect.scoped(
        Effect.flatMap(browser.hostFor(DeviceId.make("device-check")), (host) =>
          serveHostOnSocket(host, socket),
        ),
      ),
    refused: Effect.succeed(false),
    onRefused: Effect.void,
  });
}).pipe(Effect.scoped);

void app.whenReady().then(() =>
  Effect.runPromise(
    program.pipe(
      Effect.tapCause(Effect.logError),
      Effect.onError(() => Effect.sync(() => app.exit(1))),
    ),
  ),
);
