// SPDX-License-Identifier: AGPL-3.0-or-later
import { serveLinkOnSocket } from "@j3-bots/browser";
import { type LinkedBrowser, NO_SYNC } from "@j3-bots/chrome-link/protocol";
import { HTTP_PATHS, type ServerOrigin } from "@j3-bots/contracts";
import type { ChromeLinkRequest, ChromeLinkState } from "@j3-bots/desktop-bridge/chromeLink";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FiberHandle from "effect/FiberHandle";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as Scope from "effect/Scope";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { app, type BrowserWindow, dialog, shell } from "electron";
import type { HistoryStore } from "../browser/historyStore.ts";
import { makeKept } from "../browser/kept.ts";
import { linkToServer, type ServerLink } from "../browser/link.ts";
import type { Language } from "../language.ts";
import { nodeCommand } from "../restart.ts";
import { type ExtensionLink, syncs } from "./extensionLink.ts";
import {
  copyExtension,
  extensionVersion,
  hostAddress,
  hostPlaces,
  isSetUp,
  writeHost,
} from "./host.ts";
import { AskFailed, KeptLinks, makeLinks, NOTHING_KEPT } from "./links.ts";
import { listen } from "./listener.ts";
import { isOlder } from "./versions.ts";

// J3 Link for Chrome on this computer (decision 0141). Once the person set
// it up, the app listens for its host, which the browsers start for the
// extension. Each browser whose extension connects is asked about, naming
// the server: "Link Chrome?" (`links.ts`). A linked browser is relayed to
// that server, on a link socket of its own, as a host of the shared
// sign-ins with no tabs, for as long as it stays connected and the app
// signed in there, its bookmarks kept in step there while the person has
// them on, and its history with this computer's (decision 0159).

/** The browsers' names, as the person knows them. */
const BROWSER_NAMES: Record<LinkedBrowser, string> = {
  chrome: "Chrome",
  edge: "Edge",
  brave: "Brave",
  chromium: "Chromium",
};

/** A linked browser as the person knows it: "Chrome", or "Chrome · Work" for a profile they named. */
const browserName = (browser: LinkedBrowser, name: string) =>
  name === "" ? BROWSER_NAMES[browser] : `${BROWSER_NAMES[browser]} · ${name}`;

export interface ChromeLink {
  readonly state: SubscriptionRef.SubscriptionRef<ChromeLinkState>;
  /** Does what the page asks, and answers with the state after it. */
  readonly ask: (request: ChromeLinkRequest) => Effect.Effect<ChromeLinkState>;
}

/** Serves J3 Link for as long as the scope lives. */
export const serveChromeLink = Effect.fn("ChromeLink.serve")(function* (options: {
  readonly main: BrowserWindow;
  readonly language: Language;
  /** The server the app is signed in to now, as the device it is there. */
  readonly serverLink: SubscriptionRef.SubscriptionRef<ServerLink | null>;
  /** The extension the app carries, a folder. */
  readonly bundled: string;
  /** The relay the app's build carries, a script. */
  readonly relaySource: string;
  /** Where the person went, which a linked browser with its history on brings its visits to. */
  readonly history: HistoryStore;
}): Effect.fn.Return<
  ChromeLink,
  never,
  Scope.Scope | FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
> {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const context = yield* Effect.context<
    Scope.Scope | FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
  >();
  const runSync = Effect.runSyncWith(context);
  const places = hostPlaces(path, app.getPath("userData"));
  const kept = yield* makeKept(places.links, KeptLinks, NOTHING_KEPT);
  const bundled = yield* extensionVersion(options.bundled).pipe(Effect.option);
  let setUp = false;
  const state = yield* SubscriptionRef.make<ChromeLinkState>({
    setUp,
    bundled: Option.getOrNull(bundled),
    browsers: [],
    unlinked: [],
  });
  const changed = () => runSync(SubscriptionRef.set(state, stateNow()));

  /** Asks the person whether to link `link`'s browser to `server`, in a dialog over the main window. */
  const askPerson = (link: ExtensionLink, server: ServerOrigin) =>
    Effect.tryPromise({
      try: () => {
        const window = options.main;
        if (window.isDestroyed()) return Promise.resolve(false);
        if (window.isMinimized()) window.restore();
        window.show();
        const i18n = options.language.i18n();
        const browser = browserName(link.hello.browser.kind, link.name());
        const where = new URL(server).host;
        return dialog
          .showMessageBox(window, {
            type: "question",
            buttons: [i18n.t("chromeLink.ask.link"), i18n.t("chromeLink.ask.dontLink")],
            defaultId: 0,
            cancelId: 1,
            message: i18n.t("chromeLink.ask.message", { browser }),
            detail: i18n.t("chromeLink.ask.detail", { browser, server: where }),
          })
          .then((chosen) => chosen.response === 0);
      },
      catch: (cause) => new AskFailed({ cause }),
    });

  const links = yield* makeLinks({
    kept,
    serverLink: options.serverLink,
    ask: askPerson,
    relay: (link, server) =>
      linkToServer({
        origin: server.server,
        path: HTTP_PATHS.browserLink,
        token: server.token,
        serve: (socket) => serveLinkOnSocket(link.host(server.device), socket),
        // The app's own link to the server finds a token it refuses, and signs out.
        refused: Effect.succeed(false),
        onRefused: Effect.void,
        ended: (end) => Effect.logDebug("A linked browser's link to the server ended", end),
      }),
    changed: () => changed(),
    history: (link, pages, whole) => options.history.linked(link, pages, whole),
    historyForgotten: (link, urls) => options.history.linkedForgotten(link, urls),
  });

  const stateNow = (): ChromeLinkState => ({
    setUp,
    bundled: Option.getOrNull(bundled),
    browsers: kept.get().links.map(({ id, browser, sites, name, sync }) => {
      const link = links.live.get(id);
      const extension = link?.hello.extension ?? null;
      const now = link?.sync() ?? sync ?? NO_SYNC;
      return {
        id,
        browser,
        name: link?.name() ?? name ?? "",
        sites: link?.scope() ?? sites,
        connected: link !== undefined,
        extension,
        outdated: extension !== null && Option.isSome(bundled) && isOlder(extension, bundled.value),
        syncable: link !== undefined && syncs(link.hello),
        bookmarks: now.bookmarks !== null,
        history: now.history,
      };
    }),
    unlinked: kept.get().unlinked,
  });
  changed();

  // -------------------------------------------------------------------------
  // Setting the host up

  const listening = yield* FiberHandle.make<void, never>();
  /** Writes the host anew, for the browsers to start, and listens where its link file says. */
  const start = Effect.gen(function* () {
    const secret = Buffer.from(SecureRandom.randomBytesUnsafe(32)).toString("hex");
    const mint = Buffer.from(SecureRandom.randomBytesUnsafe(8)).toString("hex");
    const address = hostAddress(path, places, app.getPath("temp"), mint);
    yield* writeHost({
      places,
      relaySource: options.relaySource,
      command: nodeCommand(),
      address,
      secret,
      home: app.getPath("home"),
    });
    // What a run before left at the address: a socket file nothing listens on.
    if (process.platform !== "win32") yield* fs.remove(address, { force: true });
    const ready = yield* Deferred.make<void, Error>();
    yield* FiberHandle.run(
      listening,
      Effect.gen(function* () {
        yield* listen({ address, secret, accept: links.accept });
        yield* Deferred.succeed(ready, undefined);
        return yield* Effect.never;
      }).pipe(
        Effect.scoped,
        Effect.catch((error) => Deferred.fail(ready, error)),
      ),
    );
    yield* Deferred.await(ready);
    setUp = true;
    changed();
  }).pipe(Effect.catch((error) => Effect.logError("Setting up J3 Link's host failed", error)));

  if (yield* isSetUp(places)) yield* start;

  const ask = (request: ChromeLinkRequest): Effect.Effect<ChromeLinkState> =>
    Effect.gen(function* () {
      switch (request._tag) {
        case "state":
          break;
        case "setUp": {
          yield* Effect.gen(function* () {
            yield* fs.makeDirectory(places.folder, { recursive: true, mode: 0o700 });
            yield* copyExtension(options.bundled, places);
          }).pipe(
            Effect.catch((error) =>
              Effect.logError("Putting J3 Link's extension in place failed", error),
            ),
          );
          yield* start;
          yield* Effect.promise(() => shell.openPath(places.extension));
          break;
        }
        case "revoke":
          links.revoke(request.id);
          break;
        case "settled":
          links.settled(request.id);
          break;
        case "setSync":
          links.setSync(request.id, {
            ...(request.bookmarks === undefined ? {} : { bookmarks: request.bookmarks }),
            ...(request.history === undefined ? {} : { history: request.history }),
          });
          break;
      }
      return stateNow();
    }).pipe(Effect.provideContext(context));

  return { state, ask };
});
