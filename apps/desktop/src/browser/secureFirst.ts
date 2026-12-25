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
// This computer and a private network are left alone, as what they have is
// often plain alone, but for an address typed with no scheme, which says
// nothing of how: there too the secure one is tried, and the plain one opens
// where it does not answer, or answers with a certificate no one vouches for,
// as many a router's is, with nothing said. That certificate's error shows
// only where the plain one does not answer either.
//
// The tab's debugger holds the page's own request and answers it with a
// redirect of the browser's own (`Fetch`), so the visit stays the one it was:
// who asked for it, the page before it, its place in the history. A visit no
// one could have begin again, as a form sent, is held whole, whatever its
// address: a plain page it is sent on to is met in place. Electron's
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
 * How long a site has to begin its answer. Chrome's 3 seconds go by on a busy computer or
 * a slow network, and what comes after them here is a warning that the site has none.
 */
const ANSWER_MS = 10_000;
/** How long a name has to say where it leads: behind a proxy, which looks names up itself, it may never. */
const LOOKUP_MS = 1_000;

/** The plain pages on their way, and every answer. */
const HELD = [
  { urlPattern: "http://*", resourceType: "Document" },
  { urlPattern: "http://*", resourceType: "Document", requestStage: "Response" },
  { urlPattern: "https://*", resourceType: "Document", requestStage: "Response" },
];

/** A request held as it goes out, or, with either of the last two, as its answer comes. */
const Paused = Schema.Struct({
  requestId: Schema.String,
  frameId: Schema.String,
  request: Schema.Struct({
    url: Schema.String,
    /** The address's `#` and what follows it, which `url` leaves out. */
    urlFragment: Schema.optionalKey(Schema.String),
    method: Schema.String,
  }),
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

const originOf = (url: string) => URL.parse(url)?.origin;

export interface SecureFirst {
  /** Whether the page that failed at `url` is one whose site gave no secure connection. */
  readonly unsecured: (url: string) => boolean;
  /** Whether the page that failed at `url` was typed so with no scheme: trying again asks for both anew. */
  readonly bare: (url: string) => boolean;
  /** Whether the page is about to go on elsewhere by this, though its load reads as over. */
  readonly turning: () => boolean;
}

/** An address asked for, until its site answers, and the one the page goes on to where it does not. */
interface Wait {
  readonly asked: string;
  readonly otherwise: string;
  /** They are a private network's: the other opens, with nothing said. */
  readonly own: boolean;
  /** The certificate of `asked` cannot be trusted. */
  readonly untrusted: boolean;
}

/** Where the page is sent on to by this. */
interface Turn {
  readonly url: string;
  /** The reason it is to fail there, if it is. */
  readonly fails: string | null;
  /** The secure address to go back to, for its certificate's error, where `url` does not answer. */
  readonly untrusted: string | null;
}

/** Asks for `contents`' plain pages securely first, from once its debugger is attached until the scope ends. */
export const watchSecureFirst = (options: {
  readonly contents: WebContents;
  /** What the debugger names the page's own frame by. */
  readonly mainFrame: string;
  readonly dialogs: Pick<PageDialogs, "led" | "goOn">;
  /**
   * Whether the visit that starts now is the person's, whose pages are asked for securely, where
   * neither they nor a bot asked the browser for it.
   */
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
    /** The visit on its way could not be had to begin again. */
    let whole = false;
    /** The hosts it asked for securely. */
    let asked = new Set<string>();
    /** The plain address typed with no scheme that began it. */
    let given: string | null = null;
    /** That address, until it is asked for securely. */
    let typed: string | null = null;
    /** The host of a private network with no secure answer to trust: it opens plain. */
    let conceded: string | null = null;
    let waits: Wait | null = null;
    let turn: Turn | null = null;
    /** The reason the visit's plain page is to fail for. */
    let fails: string | null = null;
    /** The secure address whose certificate cannot be trusted, until the plain one is asked for. */
    let untrusted: string | null = null;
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
    const waitFor = (wait: Wait) => {
      stopWaiting();
      waits = wait;
      runFork(
        FiberHandle.run(
          late,
          Effect.andThen(
            Effect.sleep(ANSWER_MS),
            Effect.sync(() => void giveUp("TimedOut")),
          ),
        ),
      );
    };
    /**
     * Its site answered, whatever comes of it: from here on the browser waits for the person, or
     * for a page that is there, and nothing that follows is for want of a secure connection.
     */
    const answered = (url: string) => {
      if (waits !== null && originOf(url) === originOf(waits.asked)) stopWaiting();
    };
    const secured = (url: string) => {
      if (options.allowed(url) || URL.parse(url)?.host === conceded) return null;
      return securedAddress(url) ?? (url === typed ? url.replace(/^http:/, "https:") : null);
    };
    const goOn = (next: Turn) => {
      turn = next;
      dialogs.goOn(next.url);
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

    /**
     * The address did not answer: the plain page fails in place of the secure one, unless its site
     * is never to be plain. Of a private network, the other of the two opens.
     */
    const giveUp = async (reason: string) => {
      const waited = waits;
      const mine = visit;
      if (waited === null) return false;
      const { asked: gone, otherwise, own } = waited;
      const site = URL.parse(otherwise);
      const unreached = UNREACHED.has(reason);
      // Not of a plain address already on its way: the cache keeps the question waiting for it.
      if (
        !unreached &&
        site?.protocol === "http:" &&
        (await runPromise(usesHsts(contents.session, site.hostname)))
      )
        return false;
      if (visit !== mine || waits !== waited) return false;
      stopWaiting();
      if (own) conceded = site?.host ?? null;
      goOn({
        url: otherwise,
        fails: own ? null : unreached ? reason : UNSECURED,
        untrusted: waited.untrusted ? gone : null,
      });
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
        // Its page comes: what that loads need not pass by here.
        if (status < 300 || status >= 400) hold(false);
        return;
      }
      const address = `${request.url}${request.urlFragment ?? ""}`;
      const url = URL.parse(address);
      // A form's own request stays as sent: the page it leads to may not.
      if (url === null || request.method !== "GET") return go();
      const refuse = (reason: string) => {
        if (reason === UNSECURED) unsecured = address;
        send("Fetch.failRequest", { requestId, errorReason: reason });
      };
      if (fails !== null) return refuse(fails);
      const to = secured(address);
      if (to === null) {
        if (untrusted !== null)
          waitFor({ asked: address, otherwise: untrusted, own: true, untrusted: false });
        untrusted = null;
        return go();
      }
      // Asked for securely, the site sent the page back here.
      if (asked.has(url.host)) {
        stopWaiting();
        return refuse(UNSECURED);
      }
      const mine = visit;
      const own =
        securedAddress(address) === null ||
        inPrivateNetwork(await runPromise(leadsTo(url.hostname)));
      if (visit !== mine) return;
      if (own) {
        if (typed !== address) return go();
        // Sent back here by its site, it is plain.
        typed = null;
      } else asked.add(url.host);
      waitFor({ asked: to, otherwise: address, own, untrusted: false });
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
      untrusted = again?.untrusted ?? null;
      if (again === null) {
        unsecured = null;
        asked = new Set();
        const led = dialogs.led();
        given = led === "typed" ? details.url : null;
        typed = given;
        conceded = null;
        watched = led === "person" || led === "typed" || (led !== "bot" && options.persons());
        whole = led === "form" || led === "other";
      }
      hold(
        watched && (whole || fails !== null || untrusted !== null || secured(details.url) !== null),
      );
    };
    // From a secure page, where nothing is held, to a plain one: it goes there anew, held.
    const onRedirect = (details: Electron.Event<Electron.WebContentsWillRedirectEventParams>) => {
      if (!details.isMainFrame || !watched || holding) return;
      if (secured(details.url) === null) return;
      details.preventDefault();
      goOn({ url: details.url, fails: null, untrusted: null });
    };
    /** A page a service worker of its site answers with comes with no answer held (`Fetch`). */
    const onNavigate = (_event: Electron.Event, url: string) => answered(url);
    /**
     * The person is asked for a sign-in, and no answer is held until they give it. By a proxy, it
     * says nothing of the site: only the time stops, and Chromium's own is left.
     */
    const onLogin = (
      _event: Electron.Event,
      details: Electron.AuthenticationResponseDetails,
      { isProxy }: Electron.AuthInfo,
    ) => {
      if (!details.isRequestForNavigation) return;
      if (isProxy) runFork(FiberHandle.clear(late));
      else answered(details.url);
    };
    /**
     * They are asked for a certificate of theirs, before the connection is made. Electron names the
     * site by its host and port alone (**verified** on Linux, Electron 44).
     */
    const onCertificateAsked = (_event: Electron.Event, site: string) =>
      answered(`https://${site}`);
    /**
     * No one vouches for a certificate of a private network's: the plain page is tried first, but
     * where the address names a port, which speaks one way alone, and has just spoken securely.
     */
    const onCertificateError = (
      _event: Electron.Event,
      url: string,
      _error: string,
      _certificate: Electron.Certificate,
      _go: (trusted: boolean) => void,
      isMainFrame: boolean,
    ) => {
      if (!isMainFrame || waits?.own !== true || originOf(url) !== originOf(waits.asked)) return;
      if (URL.parse(waits.otherwise)?.port === "") waits = { ...waits, untrusted: true };
      else stopWaiting();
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
        contents.on("did-navigate", onNavigate);
        contents.on("login", onLogin);
        contents.on("select-client-certificate", onCertificateAsked);
        contents.on("certificate-error", onCertificateError);
        contents.on("did-stop-loading", onStop);
      }),
      () =>
        Effect.sync(() => {
          stopWaiting();
          if (contents.isDestroyed()) return;
          contents.debugger.off("message", onMessage);
          contents.off("did-start-navigation", onStart);
          contents.off("will-redirect", onRedirect);
          contents.off("did-navigate", onNavigate);
          contents.off("login", onLogin);
          contents.off("select-client-certificate", onCertificateAsked);
          contents.off("certificate-error", onCertificateError);
          contents.off("did-stop-loading", onStop);
        }),
    );
    return {
      unsecured: (url) => unsecured === url,
      bare: (url) => given === url,
      turning: () => turn !== null,
    };
  });
