// SPDX-License-Identifier: AGPL-3.0-or-later
import { inPrivateNetwork, securedAddress } from "@j3-bots/browser";
import * as Effect from "effect/Effect";
import * as FiberHandle from "effect/FiberHandle";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import type { WebContents } from "electron";
import { usesHsts } from "./certificates.ts";
import { asksToLeave, type PageDialogs } from "./pageDialogs.ts";

// A page the person types or follows to at a plain `http:` address is asked
// for over `https:` first, as Chrome's HTTPS-First mode asks. A site with no
// secure connection to give fails there, for the person to go on to it as it
// is, which is then kept for the site (the `unsecured` permission).
//
// The tab's debugger holds the page's own request and answers it with a
// redirect of the browser's own (`Fetch`), so the visit stays the one it was:
// who asked for it, the page before it, its place in the history. Electron's
// `webRequest` would do as much, but a listener of the app's there turns the
// ad blocker's rules off. Requests are held only while a visit that needs it
// is on its way, as `Fetch` has all of a page's files come through the
// browser's own process.
//
// Verified on Linux, Electron 44: `Fetch.enable` sent as the navigation
// starts is in time for its first request; a plain address the secure one
// redirects to is held too; and a request failed as `BlockedByClient` leaves
// the browser's error page at the plain address, with nothing sent there.

/**
 * How long a site has to begin its secure answer. Chrome's 3 seconds go by on a busy computer or
 * a slow network, and what comes after them here is a warning that the site has none.
 */
const SECURE_ANSWER_MS = 10_000;
/** How long a name has to say where it leads: behind a proxy, which looks names up itself, it may never. */
const LOOKUP_MS = 1_000;

/** The plain pages on their way, and the answers of the secure ones. */
const HELD = [
  { urlPattern: "http://*", resourceType: "Document" },
  { urlPattern: "https://*", resourceType: "Document", requestStage: "Response" },
];

/** A request held as it goes out, or, with either of the last two, as its answer comes. */
const Paused = Schema.Struct({
  requestId: Schema.String,
  frameId: Schema.String,
  request: Schema.Struct({ url: Schema.String, method: Schema.String }),
  responseStatusCode: Schema.optionalKey(Schema.Finite),
  responseErrorReason: Schema.optionalKey(Schema.String),
});
const decodePaused = Schema.decodeUnknownOption(Paused);

/** Why the browser fails the plain page itself: the reason the bar's page knows a site with no secure connection by. */
const UNSECURED = "BlockedByClient";
/** The failures that say nothing of the secure connection: the plain page would fail the same. */
const UNREACHED: ReadonlySet<string> = new Set([
  "NameNotResolved",
  "InternetDisconnected",
  "AddressUnreachable",
]);
/** Ended by the person, another visit or the ad blocker. */
const ENDED: ReadonlySet<string> = new Set(["Aborted", "BlockedByClient", "BlockedByResponse"]);

export interface SecureFirst {
  /** Whether the page that failed at `url` is one whose site gave no secure connection. */
  readonly unsecured: (url: string) => boolean;
  /** Whether the page is about to go on elsewhere by this, though its load reads as over. */
  readonly turning: () => boolean;
}

/** Where the page is sent on to by this, and the reason it is to fail there, if it is. */
interface Turn {
  readonly url: string;
  readonly fails: string | null;
}

/** Asks for `contents`' plain pages securely first, from once its debugger is attached until the scope ends. */
export const watchSecureFirst = (options: {
  readonly contents: WebContents;
  /** What the debugger names the page's own frame by. */
  readonly mainFrame: string;
  readonly dialogs: Pick<PageDialogs, "sending" | "goOn">;
  /** Whether the visit that starts now is the person's, whose pages are asked for securely. */
  readonly persons: () => boolean;
  /** Whether the person goes on to `url`'s site as it is. */
  readonly allowed: (url: string) => boolean;
}): Effect.Effect<SecureFirst, never, Scope.Scope> =>
  Effect.gen(function* () {
    const { contents, dialogs } = options;
    const context = yield* Effect.context<never>();
    const runPromise = Effect.runPromiseWith(context);
    const runFork = Effect.runForkWith(context);
    /** Gives up on a secure answer that does not come. */
    const late = yield* FiberHandle.make<void>();
    let holding = false;
    /** The visits the page began, counted: what is learned of one says nothing of the next. */
    let visit = 0;
    /** The visit on its way is one whose plain pages are asked for securely first. */
    let watched = false;
    /** The hosts it asked for securely. */
    let asked = new Set<string>();
    /** The plain address whose secure one it waits on. */
    let waits: string | null = null;
    let turn: Turn | null = null;
    /** The reason the visit's plain page is to fail for. */
    let fails: string | null = null;
    /** The plain address the page failed at for want of a secure connection. */
    let unsecured: string | null = null;

    const send = (method: string, params?: object) => {
      if (!contents.isDestroyed())
        contents.debugger.sendCommand(method, params).catch(() => undefined);
    };
    const hold = (on: boolean) => {
      if (on === holding) return;
      holding = on;
      if (on) send("Fetch.enable", { patterns: HELD });
      else send("Fetch.disable");
    };
    const stopWaiting = () => {
      waits = null;
      runFork(FiberHandle.clear(late));
    };
    const secured = (url: string) => (options.allowed(url) ? null : securedAddress(url));
    const goOn = (url: string, reason: string | null) => {
      turn = { url, fails: reason };
      dialogs.goOn(url);
    };

    /** The addresses `host` leads to; none when that is not known, or not in time. */
    const leadsTo = (host: string) =>
      Effect.promise(() =>
        contents.session.resolveHost(host).then(
          ({ endpoints }) => endpoints.map(({ address }) => address ?? ""),
          () => [],
        ),
      ).pipe(
        Effect.timeoutOption(LOOKUP_MS),
        Effect.map(Option.getOrElse((): ReadonlyArray<string> => [])),
      );

    /** The secure address did not answer: the plain page fails in its place, unless its site is never to be plain. */
    const giveUp = async (reason: string) => {
      const plain = waits;
      const mine = visit;
      if (plain === null) return false;
      const unreached = UNREACHED.has(reason);
      if (
        !unreached &&
        (await runPromise(usesHsts(contents.session, URL.parse(plain)?.hostname ?? "")))
      )
        return false;
      if (visit !== mine || waits !== plain) return false;
      stopWaiting();
      goOn(plain, unreached ? reason : UNSECURED);
      return true;
    };

    const answer = async (paused: typeof Paused.Type) => {
      const { requestId, frameId, request, responseStatusCode: status } = paused;
      const go = () => send("Fetch.continueRequest", { requestId });
      if (frameId !== options.mainFrame || !watched) return go();
      const failure = paused.responseErrorReason;
      if (failure !== undefined) {
        if (!ENDED.has(failure) && (await giveUp(failure))) return;
        stopWaiting();
        return go();
      }
      if (status !== undefined) {
        stopWaiting();
        go();
        // Its page comes: its files need not pass by here.
        if (status < 300 || status >= 400) hold(false);
        return;
      }
      /** It goes on as it is, and what its page loads need not pass by here. */
      const goPlain = () => {
        go();
        hold(false);
      };
      const url = URL.parse(request.url);
      const to = secured(request.url);
      if (url === null || request.method !== "GET" || (fails === null && to === null))
        return goPlain();
      const refuse = (reason: string) => {
        if (reason === UNSECURED) unsecured = request.url;
        send("Fetch.failRequest", { requestId, errorReason: reason });
      };
      if (fails !== null) return refuse(fails);
      // Asked for securely, the site sent the page back here.
      if (asked.has(url.host)) {
        stopWaiting();
        return refuse(UNSECURED);
      }
      const mine = visit;
      const addresses = await runPromise(leadsTo(url.hostname));
      if (visit !== mine) return;
      if (inPrivateNetwork(addresses)) return goPlain();
      asked.add(url.host);
      stopWaiting();
      waits = request.url;
      runFork(
        FiberHandle.run(
          late,
          Effect.andThen(
            Effect.sleep(SECURE_ANSWER_MS),
            Effect.sync(() => void giveUp("TimedOut")),
          ),
        ),
      );
      send("Fetch.fulfillRequest", {
        requestId,
        responseCode: 307,
        responseHeaders: [{ name: "Location", value: to }],
      });
    };

    const onMessage = (_event: Electron.Event, method: string, params: unknown) => {
      if (method !== "Fetch.requestPaused") return;
      const paused = decodePaused(params);
      if (Option.isSome(paused)) void answer(paused.value);
    };
    const onStart = (details: {
      readonly url: string;
      readonly isMainFrame: boolean;
      readonly isSameDocument: boolean;
    }) => {
      if (!details.isMainFrame || details.isSameDocument || asksToLeave(details.url)) return;
      const again = turn?.url === details.url ? turn : null;
      turn = null;
      visit += 1;
      stopWaiting();
      fails = again?.fails ?? null;
      if (again === null) {
        unsecured = null;
        asked = new Set();
        watched = options.persons();
      }
      hold(watched && (fails !== null || secured(details.url) !== null));
    };
    // From a secure page, where nothing is held, to a plain one: it goes there anew, held.
    const onRedirect = (details: Electron.Event<Electron.WebContentsWillRedirectEventParams>) => {
      if (!details.isMainFrame || !watched || holding || dialogs.sending()) return;
      if (secured(details.url) === null) return;
      details.preventDefault();
      goOn(details.url, null);
    };
    const onStop = () => {
      if (contents.isLoading()) return;
      visit += 1;
      stopWaiting();
      hold(false);
    };
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        contents.debugger.on("message", onMessage);
        contents.on("did-start-navigation", onStart);
        contents.on("will-redirect", onRedirect);
        contents.on("did-stop-loading", onStop);
      }),
      () =>
        Effect.sync(() => {
          stopWaiting();
          if (contents.isDestroyed()) return;
          contents.debugger.off("message", onMessage);
          contents.off("did-start-navigation", onStart);
          contents.off("will-redirect", onRedirect);
          contents.off("did-stop-loading", onStop);
        }),
    );
    return {
      unsecured: (url) => unsecured === url,
      turning: () => turn !== null,
    };
  });
