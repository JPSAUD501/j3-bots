// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  decodeExtensionMessage,
  type ExtensionMessage,
  type HistoryPage,
  LINK_PROTOCOL_VERSION,
  LinkedBrowser,
  LinkSync,
  LinkToken,
  OLDEST_LINK_PROTOCOL,
  ProfileName,
} from "@j3-bots/chrome-link/protocol";
import { BrowserLinkScope, ServerOrigin } from "@j3-bots/contracts";
import { ChromeLinkUnlinked } from "@j3-bots/desktop-bridge/chromeLink";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FiberHandle from "effect/FiberHandle";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type { Kept } from "../browser/kept.ts";
import type { ServerLink } from "../browser/link.ts";
import { type ExtensionLink, makeExtensionLink, type NativeConnection } from "./extensionLink.ts";
import type { Accepted } from "./listener.ts";

// The browsers the person linked, and what each connection of J3 Link does
// (decision 0141). A browser is linked to one server, the one the app was
// signed in to when the person said yes, and relayed only while the app is
// signed in there: signed in to another server, the app asks the person
// again, naming it. Each browser is asked about once at a time. Unlinked,
// from the extension or from J3 Bots, its sites wait for the person to say
// whether J3 Bots keeps their sign-ins, and so do those of an Unlink the
// app did not hear, which the extension tells it as it next connects.
//
// A linked browser may keep its bookmarks and history in step too (decision
// 0171). Its history comes to this computer's; its bookmarks go to the
// server, from one linked browser on this computer at a time, the one whose
// bookmarks the person turned on last: two profiles never bring the same
// bookmarks together with J3 Bots' twice over, and the others are told to
// turn theirs off.

/** What the app keeps of J3 Link between launches. */
export const KeptLinks = Schema.Struct({
  /** The browsers the person linked, each to a server, with the sites each shared as it last said. */
  links: Schema.Array(
    Schema.Struct({
      id: LinkToken,
      browser: LinkedBrowser,
      sites: BrowserLinkScope,
      server: ServerOrigin,
      /** The name the person gave its profile, as it last said. */
      name: Schema.optionalKey(ProfileName),
      /** What it keeps in step besides, as it last said. */
      sync: Schema.optionalKey(LinkSync),
    }),
  ),
  /** Links revoked in J3 Bots that have not connected since: told to unlink as they do. */
  revoked: Schema.Array(LinkToken),
  unlinked: Schema.Array(ChromeLinkUnlinked),
});
export type KeptLinks = typeof KeptLinks.Type;
export const NOTHING_KEPT: KeptLinks = { links: [], revoked: [], unlinked: [] };

/** The question whether to link a browser could not be put to the person. */
export class AskFailed extends Schema.TaggedError<AskFailed>()("ChromeLinkAskFailed", {
  cause: Schema.Defect(),
}) {}

export interface LinksOptions {
  readonly kept: Kept<KeptLinks>;
  /** The server the app is signed in to now, as the device it is there. */
  readonly serverLink: SubscriptionRef.SubscriptionRef<ServerLink | null>;
  /** Asks the person whether to link `link`'s browser to `server`. */
  readonly ask: (link: ExtensionLink, server: ServerOrigin) => Effect.Effect<boolean, AskFailed>;
  /** Relays `link` to `server` until interrupted. */
  readonly relay: (link: ExtensionLink, server: ServerLink) => Effect.Effect<void>;
  /** Hears that what is kept, or connected, changed. */
  readonly changed: () => void;
  /** A linked browser's history holds these visits to `pages`, or these are all it holds (`whole`). */
  readonly history: (link: LinkToken, pages: ReadonlyArray<HistoryPage>, whole: boolean) => void;
  /** A linked browser removed every visit to `urls`. */
  readonly historyForgotten: (link: LinkToken, urls: ReadonlyArray<string>) => void;
}

export interface Links {
  /** The links connected now, by their id. */
  readonly live: ReadonlyMap<LinkToken, ExtensionLink>;
  /** What the app does with a connection the host proved. */
  readonly accept: (connection: NativeConnection) => Accepted;
  /** The person revoked a link in J3 Bots: its sites wait for their choice. */
  readonly revoke: (id: LinkToken) => void;
  /** The person chose what J3 Bots keeps of an unlinked browser's sites. */
  readonly settled: (id: LinkToken) => void;
  /** The person changed in J3 Bots what a linked browser, connected, keeps in step. */
  readonly setSync: (
    id: LinkToken,
    change: { readonly bookmarks?: boolean; readonly history?: boolean },
  ) => void;
}

type Unheard = Extract<ExtensionMessage, { readonly _tag: "unheard" }>;

/** Whether the app links an extension of `protocol`. */
const spoken = (protocol: number) =>
  protocol >= OLDEST_LINK_PROTOCOL && protocol <= LINK_PROTOCOL_VERSION;

export const makeLinks = Effect.fn("ChromeLink.makeLinks")(function* (
  options: LinksOptions,
): Effect.fn.Return<Links, never, Scope.Scope> {
  const { kept } = options;
  const context = yield* Effect.context<Scope.Scope>();
  const runFork = Effect.runForkWith(context);
  const runSync = Effect.runSyncWith(context);
  const live = new Map<LinkToken, ExtensionLink>();
  /** The questions asked now, by link and server: every connection of a link waits for the one answer. */
  const asking = new Map<string, Deferred.Deferred<boolean, AskFailed>>();

  const keep = (update: (was: KeptLinks) => KeptLinks) => {
    kept.set(update(kept.get()));
    options.changed();
  };
  const isKept = (id: LinkToken) => kept.get().links.some((each) => each.id === id);
  /** Keeps what `link` says of itself now, if it is linked. */
  const keepSaid = (link: ExtensionLink) => {
    const { hello } = link;
    if (!isKept(hello.link)) return;
    keep((was) => ({
      ...was,
      links: was.links.map((each) =>
        each.id === hello.link ? { ...each, name: link.name(), sync: link.sync() } : each,
      ),
    }));
    oneOnBookmarks();
  };
  /**
   * Of the linked browsers, the one whose bookmarks the person turned on
   * last keeps them on; each other one connected is told to turn them off,
   * and one not connected is told as it connects.
   */
  const oneOnBookmarks = () => {
    let latest: { readonly id: LinkToken; readonly since: number } | undefined;
    for (const each of kept.get().links) {
      const since = each.sync?.bookmarks;
      if (since === undefined || since === null) continue;
      if (latest === undefined || since > latest.since) latest = { id: each.id, since };
    }
    for (const [id, link] of live)
      if (id !== latest?.id && isKept(id) && link.sync().bookmarks !== null)
        link.setSync({ bookmarks: false });
  };
  /** A linked browser is forgotten; its sites wait for the person's choice. */
  const forget = (
    was: KeptLinks,
    id: LinkToken,
    browser: LinkedBrowser,
    sites: BrowserLinkScope,
  ): KeptLinks => ({
    links: was.links.filter((link) => link.id !== id),
    revoked: was.revoked.filter((revoked) => revoked !== id),
    unlinked:
      sites.length === 0
        ? was.unlinked
        : [...was.unlinked.filter((each) => each.id !== id), { id, browser, sites }],
  });

  /**
   * Asks the person whether to link `link`'s browser to `server`, and keeps
   * a yes. Not interrupted once asked, so the answer counts even when the
   * connection that asked closes first. However the question ends, the next
   * connection may ask again: one that failed is not a no.
   */
  const askToLink = Effect.fn("ChromeLink.askToLink")(function* (
    link: ExtensionLink,
    server: ServerOrigin,
  ) {
    const { hello } = link;
    const key = `${hello.link} ${server}`;
    const known = asking.get(key);
    if (known !== undefined) return yield* Deferred.await(known);
    const answer = yield* Deferred.make<boolean, AskFailed>();
    asking.set(key, answer);
    return yield* options.ask(link, server).pipe(
      Effect.tap((linked) =>
        Effect.sync(() => {
          if (!linked) return;
          keep((was) => ({
            ...was,
            links: [
              ...was.links.filter((each) => each.id !== hello.link),
              {
                id: hello.link,
                browser: hello.browser.kind,
                sites: link.scope(),
                server,
                name: link.name(),
                sync: link.sync(),
              },
            ],
          }));
          oneOnBookmarks();
        }),
      ),
      Effect.onExit((exit) =>
        Effect.andThen(
          Effect.sync(() => asking.delete(key)),
          Deferred.done(answer, exit),
        ),
      ),
    );
  }, Effect.uninterruptible);

  /**
   * Relays `link` to the server the app is signed in to, while the person
   * linked it there, until the link closes or they say no.
   */
  const relay = Effect.fn("ChromeLink.relay")(function* (link: ExtensionLink) {
    const toServer = yield* FiberHandle.make<void, never>();
    yield* SubscriptionRef.changes(options.serverLink).pipe(
      Stream.runForEachWhile(
        Effect.fnUntraced(function* (server: ServerLink | null) {
          yield* FiberHandle.clear(toServer);
          if (server === null) {
            link.status("waiting");
            return true;
          }
          const linkedTo = kept.get().links.find((each) => each.id === link.hello.link)?.server;
          if (linkedTo !== server.server) {
            link.status("asking");
            const linked = yield* askToLink(link, server.server).pipe(
              Effect.catch((error) =>
                Effect.as(Effect.logWarning("Asking to link a browser failed", error), undefined),
              ),
            );
            if (linked === undefined) {
              // The extension connects again later, and is asked again.
              link.close();
              return false;
            }
            if (!linked) {
              link.status("declined");
              link.close();
              return false;
            }
          }
          link.status("linked");
          yield* FiberHandle.run(toServer, options.relay(link, server));
          return true;
        }),
      ),
    );
  }, Effect.scoped);

  const serveLink = Effect.fn("ChromeLink.serveLink")(function* (link: ExtensionLink) {
    const { hello } = link;
    if (!spoken(hello.protocol)) {
      link.status("otherProtocol");
      return link.close();
    }
    if (kept.get().revoked.includes(hello.link)) {
      keep((was) => ({ ...was, revoked: was.revoked.filter((id) => id !== hello.link) }));
      return link.unlink();
    }
    // Another connection of the same link is its browser's newer one.
    live.get(hello.link)?.close();
    live.set(hello.link, link);
    options.changed();
    keepSaid(link);
    yield* relay(link).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          if (live.get(hello.link) === link) live.delete(hello.link);
          options.changed();
        }),
      ),
    );
  });

  /** The person unlinked a browser while the app did not hear it: forgotten, as if it had. */
  const unheard = (connection: NativeConnection, said: Unheard) => {
    if (!spoken(said.protocol)) {
      connection.post({ _tag: "status", status: "otherProtocol" });
      return connection.close();
    }
    const known = kept.get().links.find((link) => link.id === said.link);
    if (known !== undefined) keep((was) => forget(was, said.link, known.browser, said.scope));
    else if (kept.get().revoked.includes(said.link))
      keep((was) => ({ ...was, revoked: was.revoked.filter((id) => id !== said.link) }));
    connection.post({ _tag: "unlink" });
    connection.close();
  };

  const accept = (connection: NativeConnection): Accepted => {
    let first = true;
    let link: ExtensionLink | undefined;
    let serving: Fiber.Fiber<void> | undefined;
    return {
      message: (raw) => {
        if (link !== undefined) return link.received(raw);
        if (!first) return;
        first = false;
        const said = decodeExtensionMessage(raw);
        // The extension says hello first, or what the app missed, or is not the extension the app knows.
        if (said._tag === "None") return connection.close();
        if (said.value._tag === "unheard") return unheard(connection, said.value);
        if (said.value._tag !== "hello") return connection.close();
        const hello = said.value;
        const made = runSync(
          makeExtensionLink({
            connection,
            hello,
            scopeChanged: (sites) => {
              if (!kept.get().links.some((each) => each.id === hello.link)) return;
              keep((was) => ({
                ...was,
                links: was.links.map((each) =>
                  each.id === hello.link ? { ...each, sites } : each,
                ),
              }));
            },
            unlinked: (sites) => {
              keep((was) => forget(was, hello.link, hello.browser.kind, sites));
              made.unlink();
            },
            syncChanged: () => keepSaid(made),
            named: () => keepSaid(made),
            history: (pages, whole) => {
              if (isKept(hello.link)) options.history(hello.link, pages, whole);
            },
            historyForgotten: (urls) => {
              if (isKept(hello.link)) options.historyForgotten(hello.link, urls);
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

  return {
    live,
    accept,
    revoke: (id) => {
      const known = kept.get().links.find((link) => link.id === id);
      if (known === undefined) return;
      const link = live.get(id);
      keep((was) => {
        const forgotten = forget(was, id, known.browser, link?.scope() ?? known.sites);
        return link === undefined
          ? { ...forgotten, revoked: [...forgotten.revoked, id] }
          : forgotten;
      });
      link?.unlink();
    },
    settled: (id) =>
      keep((was) => ({ ...was, unlinked: was.unlinked.filter((each) => each.id !== id) })),
    setSync: (id, change) => {
      if (isKept(id)) live.get(id)?.setSync(change);
    },
  };
});
