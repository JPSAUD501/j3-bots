// SPDX-License-Identifier: AGPL-3.0-or-later
import { serveLinkOnSocket } from "@j3-bots/browser";
import {
  decodeExtensionMessage,
  LINK_PROTOCOL_VERSION,
  LinkedBrowser,
  LinkToken,
} from "@j3-bots/chrome-link/protocol";
import { BrowserLinkScope, HTTP_PATHS } from "@j3-bots/contracts";
import {
  type ChromeLinkRequest,
  type ChromeLinkState,
  ChromeLinkUnlinked,
} from "@j3-bots/desktop-bridge/chromeLink";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FiberHandle from "effect/FiberHandle";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { app, type BrowserWindow, dialog, shell } from "electron";
import { makeKept } from "../browser/kept.ts";
import { linkToServer, type ServerLink } from "../browser/link.ts";
import type { Language } from "../language.ts";
import { nodeCommand } from "../restart.ts";
import { type ExtensionLink, makeExtensionLink, type NativeConnection } from "./extensionLink.ts";
import {
  copyExtension,
  extensionVersion,
  hostAddress,
  hostPlaces,
  isSetUp,
  writeHost,
} from "./host.ts";
import { type Accepted, listen } from "./listener.ts";
import { isOlder } from "./versions.ts";

// J3 Link for Chrome on this computer (decision 0141). Once the person set
// it up, the app listens for its host, which the browsers start for the
// extension. Each browser whose extension connects is asked about once:
// "Link Chrome?". A linked browser is relayed to the server the app is
// signed in to, on a link socket of its own, as a host of the shared
// sign-ins with no tabs, for as long as it stays connected and the app
// signed in. Unlinked, from the extension or from J3 Bots, its sites wait
// for the person to say whether J3 Bots keeps their sign-ins.

/** What the app keeps of J3 Link between launches. */
const Kept = Schema.Struct({
  /** The browsers the person linked, with the sites each shared as it last said. */
  links: Schema.Array(
    Schema.Struct({ id: LinkToken, browser: LinkedBrowser, sites: BrowserLinkScope }),
  ),
  /** Links revoked in J3 Bots that have not connected since: told to unlink as they do. */
  revoked: Schema.Array(LinkToken),
  unlinked: Schema.Array(ChromeLinkUnlinked),
});
type Kept = typeof Kept.Type;
const NOTHING_KEPT: Kept = { links: [], revoked: [], unlinked: [] };

/** The browsers' names, as the person knows them. */
const BROWSER_NAMES: Record<LinkedBrowser, string> = {
  chrome: "Chrome",
  edge: "Edge",
  brave: "Brave",
  chromium: "Chromium",
};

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
  const runFork = Effect.runForkWith(context);
  const runSync = Effect.runSyncWith(context);
  const places = hostPlaces(path, app.getPath("userData"));
  const kept = yield* makeKept(places.links, Kept, NOTHING_KEPT);
  const bundled = yield* extensionVersion(options.bundled).pipe(Effect.option);
  /** The links connected now, by their id. */
  const live = new Map<LinkToken, ExtensionLink>();
  /** The person is asked about each link once at a time: every connection of it waits for the one answer. */
  const asking = new Map<LinkToken, Deferred.Deferred<boolean>>();
  let setUp = false;

  const stateNow = (): ChromeLinkState => ({
    setUp,
    bundled: Option.getOrNull(bundled),
    browsers: kept.get().links.map(({ id, browser, sites }) => {
      const link = live.get(id);
      const extension = link?.hello.extension ?? null;
      return {
        id,
        browser,
        sites: link?.scope() ?? sites,
        connected: link !== undefined,
        extension,
        outdated: extension !== null && Option.isSome(bundled) && isOlder(extension, bundled.value),
      };
    }),
    unlinked: kept.get().unlinked,
  });
  const state = yield* SubscriptionRef.make(stateNow());
  const changed = () => runSync(SubscriptionRef.set(state, stateNow()));

  const keep = (update: (was: Kept) => Kept) => {
    kept.set(update(kept.get()));
    changed();
  };
  const approved = (id: LinkToken) => kept.get().links.some((link) => link.id === id);
  /** A linked browser is forgotten; its sites wait for the person's choice. */
  const forget = (
    was: Kept,
    id: LinkToken,
    browser: LinkedBrowser,
    sites: BrowserLinkScope,
  ): Kept => ({
    links: was.links.filter((link) => link.id !== id),
    revoked: was.revoked.filter((revoked) => revoked !== id),
    unlinked:
      sites.length === 0
        ? was.unlinked
        : [...was.unlinked.filter((each) => each.id !== id), { id, browser, sites }],
  });

  // -------------------------------------------------------------------------
  // Asking the person

  /**
   * Asks the person whether to link `link`'s browser, and keeps a yes. One
   * question at a time per link: another connection of it waits for the same
   * answer. Not interrupted once asked, so the answer counts even when the
   * connection that asked closes first.
   */
  const askToLink = Effect.fn("ChromeLink.askToLink")(function* (link: ExtensionLink) {
    const { hello } = link;
    const known = asking.get(hello.link);
    if (known !== undefined) return yield* Deferred.await(known);
    const answer = yield* Deferred.make<boolean>();
    asking.set(hello.link, answer);
    const i18n = options.language.i18n();
    const browser = BROWSER_NAMES[hello.browser.kind];
    const chosen = yield* Effect.promise(() => {
      const window = options.main;
      if (window.isDestroyed()) return Promise.resolve({ response: 1, checkboxChecked: false });
      if (window.isMinimized()) window.restore();
      window.show();
      return dialog.showMessageBox(window, {
        type: "question",
        buttons: [i18n.t("chromeLink.ask.link"), i18n.t("chromeLink.ask.dontLink")],
        defaultId: 0,
        cancelId: 1,
        message: i18n.t("chromeLink.ask.message", { browser }),
        detail: i18n.t("chromeLink.ask.detail", { browser }),
      });
    });
    const linked = chosen.response === 0;
    if (linked)
      keep((was) => ({
        ...was,
        links: [
          ...was.links.filter((each) => each.id !== hello.link),
          { id: hello.link, browser: hello.browser.kind, sites: link.scope() },
        ],
      }));
    asking.delete(hello.link);
    yield* Deferred.succeed(answer, linked);
    return linked;
  }, Effect.uninterruptible);

  // -------------------------------------------------------------------------
  // A connection from the extension

  /** Relays `link` to the server the app is signed in to, as long as both last. */
  const relay = Effect.fn("ChromeLink.relay")(function* (link: ExtensionLink) {
    const toServer = yield* FiberHandle.make<void, never>();
    yield* SubscriptionRef.changes(options.serverLink).pipe(
      Stream.runForEach((server) => {
        if (server === null) {
          link.status("waiting");
          return FiberHandle.clear(toServer);
        }
        link.status("linked");
        return FiberHandle.run(
          toServer,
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
        );
      }),
    );
  }, Effect.scoped);

  const serveLink = Effect.fn("ChromeLink.serveLink")(function* (link: ExtensionLink) {
    const { hello } = link;
    if (hello.protocol !== LINK_PROTOCOL_VERSION) {
      link.status("otherProtocol");
      return link.close();
    }
    if (kept.get().revoked.includes(hello.link)) {
      keep((was) => ({ ...was, revoked: was.revoked.filter((id) => id !== hello.link) }));
      return link.unlink();
    }
    if (!approved(hello.link)) {
      link.status("asking");
      if (!(yield* askToLink(link))) {
        link.status("declined");
        return link.close();
      }
    }
    // Another connection of the same link is its browser's newer one.
    live.get(hello.link)?.close();
    live.set(hello.link, link);
    changed();
    yield* relay(link).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          if (live.get(hello.link) === link) live.delete(hello.link);
          changed();
        }),
      ),
    );
  });

  const accept = (connection: NativeConnection): Accepted => {
    let link: ExtensionLink | undefined;
    let serving: Fiber.Fiber<void> | undefined;
    return {
      message: (raw) => {
        if (link !== undefined) return link.received(raw);
        const hello = decodeExtensionMessage(raw);
        // The extension says hello first, or is not the extension the app knows.
        if (hello._tag === "None" || hello.value._tag !== "hello") return connection.close();
        const said = hello.value;
        const made = runSync(
          makeExtensionLink({
            connection,
            hello: said,
            scopeChanged: (sites) => {
              if (!approved(said.link)) return;
              keep((was) => ({
                ...was,
                links: was.links.map((each) => (each.id === said.link ? { ...each, sites } : each)),
              }));
            },
            unlinked: (sites) => {
              keep((was) => forget(was, said.link, said.browser.kind, sites));
              made.unlink();
            },
          }),
        );
        link = made;
        serving = runFork(serveLink(made));
      },
      closed: () => {
        link?.closed();
        if (serving !== undefined) runFork(Fiber.interrupt(serving));
      },
    };
  };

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
        yield* listen({ address, secret, accept });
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
        case "revoke": {
          const known = kept.get().links.find((link) => link.id === request.id);
          if (known === undefined) break;
          const link = live.get(request.id);
          keep((was) => {
            const forgotten = forget(was, request.id, known.browser, link?.scope() ?? known.sites);
            return link === undefined
              ? { ...forgotten, revoked: [...forgotten.revoked, request.id] }
              : forgotten;
          });
          link?.unlink();
          break;
        }
        case "settled":
          keep((was) => ({
            ...was,
            unlinked: was.unlinked.filter((each) => each.id !== request.id),
          }));
          break;
      }
      return stateNow();
    }).pipe(Effect.provideContext(context));

  return { state, ask };
});
