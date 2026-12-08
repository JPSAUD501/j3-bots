// SPDX-License-Identifier: AGPL-3.0-or-later
import type { PageCommand, PageReach } from "@j3-bots/browser";
import type { ProtectedMediaState } from "@j3-bots/desktop-bridge/protectedMedia";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import type { VmpSignature } from "../vmpSignature.ts";

// Whether a tab's page failed to play protected video because of this build
// (decision 0177): its Widevine CDM is missing, or, on Windows and macOS
// without a production VMP signature, a license server refused it. The
// browser then offers to carry on in the person's own Chrome
// (docs/architecture/browser.md, "Protected video").
//
// No event of Chromium's or the debugger's tells either: a page asks for the
// key system and talks to its license server in its own script, and a
// refusal is an answer the page reads, never a media error. So each
// document runs, first, a script of the watch's in the page's own world, as
// the passkey watch does (packages/browser, passkeys.ts): it takes a binding
// of a random name off the page's global, and wraps the browser's own
// `requestMediaKeySystemAccess`, `createMediaKeys`, `createSession` and
// `update` in proxies that call them as the page did and hand back what they
// gave, watching only what the browser answered for Widevine:
//
// - `unavailable`: the browser refused Widevine, or its media keys.
// - `refused`: a session asked for a license (a `license-request`
//   message), and no key of it became usable: `update` rejected the
//   answer, a key's status became `internal-error`, the session closed, or
//   no key came within `LICENSE_WAIT_MS`. A license server that refuses
//   answers the page's request with an error, which the page reads and
//   need never hand to `update` (Assumed: Shaka Player, for one, reports a
//   failed license request as its error 6007 and goes no further), so the
//   wait is what sees it.
// - `licensed`: a key of such a session became usable; the page plays.

/** What failed on a tab's page, for this build's sake as far as the page shows. */
export type ProtectedVideoFailure = "unavailable" | "refused";

/**
 * Whether the browser offers another browser for a page whose protected
 * video failed on this computer: only where this build is why.
 *
 * - Widevine unavailable, while the CDM is not set up: Chrome has its own,
 *   on every platform and whatever the signature. With the CDM set up, a
 *   refusal is the page asking for what no desktop Chrome has either (a
 *   hardware-secure robustness on Linux, say).
 * - A license refused, on Windows and macOS with the development VMP
 *   signature: a license server that requires VMP refuses such a client
 *   (Read, castlabs' wiki, VMP), and Chrome carries Google's own. On Linux,
 *   which has no VMP, or with the production signature, a refusal is the
 *   service's own (the person's plan, their region), which Chrome would
 *   meet too.
 */
export const offersAnotherBrowser = (input: {
  readonly failure: ProtectedVideoFailure | null;
  readonly cdm: ProtectedMediaState;
  readonly platform: NodeJS.Platform;
  readonly signature: VmpSignature;
}): boolean => {
  switch (input.failure) {
    case null:
      return false;
    case "unavailable":
      return input.cdm._tag !== "ready";
    case "refused":
      return (
        input.cdm._tag === "ready" &&
        input.signature === "development" &&
        (input.platform === "win32" || input.platform === "darwin")
      );
  }
};

/**
 * How long a session that asked for a license may wait for a usable key
 * before the watch counts it refused. A license comes back in a second or
 * two; a page that is still waiting after this cannot play.
 */
export const LICENSE_WAIT_MS = 15_000;

/** What a document tells the watch, besides the nonce. */
const REPORTS = ["unavailable", "refused", "licensed"] as const;
type Report = (typeof REPORTS)[number];

/**
 * The script each document runs first, in the page's own world. It takes
 * the binding and removes it from the page's global before any of the
 * page's script runs, and takes every built-in it uses then, so a page that
 * replaces one later learns nothing it could tell the host and changes
 * nothing it watches. What it tells starts with `nonce`, which only it and
 * the host know. A proxy's source shows as `function () { [native code] }`,
 * where the browser's names the function: a page that looks can tell, and
 * nothing pretends otherwise. Every call goes on as the page made it, and
 * gives the page what the browser gave; the watch only adds its own
 * handlers to the promises, which marks a refusal the page leaves unhandled
 * as handled.
 */
const protectedVideoScript = (options: {
  readonly binding: string;
  readonly nonce: string;
}): string => `(() => {
  "use strict";
  const NONCE = ${JSON.stringify(options.nonce)};
  const WAIT = ${String(LICENSE_WAIT_MS)};
  const tell = globalThis[${JSON.stringify(options.binding)}];
  try { delete globalThis[${JSON.stringify(options.binding)}]; } catch {}
  if (
    typeof tell !== "function" ||
    typeof Navigator !== "function" ||
    typeof MediaKeySystemAccess !== "function" ||
    typeof MediaKeys !== "function" ||
    typeof MediaKeySession !== "function" ||
    typeof MediaKeyStatusMap !== "function" ||
    typeof MediaKeyMessageEvent !== "function"
  ) return;
  const { apply, defineProperty, getOwnPropertyDescriptor } = Reflect;
  const getter = (proto, name) => getOwnPropertyDescriptor(proto, name)?.get;
  const keySystemOf = getter(MediaKeySystemAccess.prototype, "keySystem");
  const statusesOf = getter(MediaKeySession.prototype, "keyStatuses");
  const closedOf = getter(MediaKeySession.prototype, "closed");
  const messageTypeOf = getter(MediaKeyMessageEvent.prototype, "messageType");
  const eachStatus = MediaKeyStatusMap.prototype.forEach;
  if (
    typeof keySystemOf !== "function" ||
    typeof statusesOf !== "function" ||
    typeof closedOf !== "function" ||
    typeof messageTypeOf !== "function" ||
    typeof eachStatus !== "function"
  ) return;
  const Wrap = Proxy;
  const then = Promise.prototype.then;
  const listen = EventTarget.prototype.addEventListener;
  const startsWith = String.prototype.startsWith;
  const later = setTimeout;
  const cancel = clearTimeout;
  const Marks = WeakSet;
  const mark = Marks.prototype.add;
  const marked = Marks.prototype.has;
  const Ends = WeakMap;
  const endOf = Ends.prototype.get;
  const keepEnd = Ends.prototype.set;
  const widevineKeys = new Marks();
  const ends = new Ends();
  const say = (what) => { try { tell(NONCE + " " + what); } catch {} };
  const widevine = (name) =>
    typeof name === "string" &&
    (name === "com.widevine.alpha" || apply(startsWith, name, ["com.widevine.alpha."]));
  const usable = { __proto__: null, "usable": true, "output-downscaled": true, "usable-in-future": true };
  const wrap = (proto, name, handler) => {
    const original = proto[name];
    if (typeof original !== "function") return;
    defineProperty(proto, name, {
      value: new Wrap(original, { __proto__: null, apply: handler }),
      writable: true,
      enumerable: true,
      configurable: true,
    });
  };
  const watch = (session) => {
    let asked = false;
    let done = false;
    let timer = null;
    const end = (what) => {
      if (done) return;
      done = true;
      if (timer !== null) cancel(timer);
      say(what);
    };
    apply(keepEnd, ends, [session, end]);
    apply(listen, session, ["message", (event) => {
      let type;
      try { type = apply(messageTypeOf, event, []); } catch { return; }
      if (type !== "license-request" || done || asked) return;
      asked = true;
      timer = later(() => end("refused"), WAIT);
    }]);
    apply(listen, session, ["keystatuseschange", () => {
      if (!asked) return;
      let good = false;
      let broken = false;
      try {
        apply(eachStatus, apply(statusesOf, session, []), [(status) => {
          if (usable[status] === true) good = true;
          else if (status === "internal-error") broken = true;
        }]);
      } catch { return; }
      if (good) end("licensed");
      else if (broken) end("refused");
    }]);
    try {
      apply(then, apply(closedOf, session, []), [() => { if (asked) end("refused"); }]);
    } catch {}
  };
  wrap(Navigator.prototype, "requestMediaKeySystemAccess", (target, self, args) => {
    const asked = apply(target, self, args);
    if (widevine(args[0])) apply(then, asked, [undefined, () => say("unavailable")]);
    return asked;
  });
  wrap(MediaKeySystemAccess.prototype, "createMediaKeys", (target, self, args) => {
    const made = apply(target, self, args);
    let ours = false;
    try { ours = widevine(apply(keySystemOf, self, [])); } catch {}
    if (ours) apply(then, made, [(keys) => { apply(mark, widevineKeys, [keys]); }, () => say("unavailable")]);
    return made;
  });
  wrap(MediaKeys.prototype, "createSession", (target, self, args) => {
    const session = apply(target, self, args);
    if (apply(marked, widevineKeys, [self])) watch(session);
    return session;
  });
  wrap(MediaKeySession.prototype, "update", (target, self, args) => {
    const updated = apply(target, self, args);
    const end = apply(endOf, ends, [self]);
    if (end !== undefined) apply(then, updated, [undefined, () => end("refused")]);
    return updated;
  });
})();`;

/** What a document tells the watch at most: the nonce and one word. */
const MAX_CALL_LENGTH = 128;

/** What the watch has of a tab's page. */
export interface ProtectedVideoWatch {
  /**
   * What failed in the page's document, its frames' included, while no bot
   * was on the tab: `null` when nothing did, or once a license came.
   */
  readonly failure: () => ProtectedVideoFailure | null;
}

/** Random text for a name or a secret: hex, as no page could guess it. */
const randomText = (bytes: number) =>
  Buffer.from(SecureRandom.randomBytesUnsafe(bytes)).toString("hex");

const ignore = () => undefined;

/**
 * Watches a tab's page and the frames of other sites in it, through
 * `reach`, for as long as the scope lives. What a document tells while
 * `counts` says no (a bot is on the tab) is not taken: a bot's tab gets no
 * offer. Each new document of the page starts with nothing failed.
 * `changed` is called whenever `failure` may have changed.
 */
export const watchProtectedVideo = (options: {
  readonly reach: PageReach;
  readonly counts: () => boolean;
  readonly changed: () => void;
}): Effect.Effect<ProtectedVideoWatch, never, Scope.Scope> =>
  Effect.gen(function* () {
    const { reach } = options;
    const binding = randomText(12);
    const nonce = randomText(16);
    const script = protectedVideoScript({ binding, nonce });
    const decodeCall = Schema.decodeUnknownOption(
      Schema.Tuple([Schema.Literal(nonce), Schema.Literals(REPORTS)]),
    );
    const decodeBinding = Schema.decodeUnknownOption(
      Schema.Struct({ name: Schema.String, payload: Schema.String }),
    );

    let unavailable = false;
    let refused = false;
    let licensed = false;
    const failure = (): ProtectedVideoFailure | null =>
      licensed ? null : refused ? "refused" : unavailable ? "unavailable" : null;
    const update = (change: () => void) => {
      const before = failure();
      change();
      if (failure() !== before) options.changed();
    };
    const take = (report: Report) =>
      update(() => {
        if (report === "unavailable") unavailable = true;
        else if (report === "refused") refused = true;
        else licensed = true;
      });

    /** Sends a target what lets its documents tell the watch; a page or a frame gone meanwhile ignores it. */
    const install = (session: string) =>
      Promise.allSettled(
        (
          [
            { method: "Page.enable", params: {} },
            // The binding first: the script finds it on the document's global.
            { method: "Runtime.addBinding", params: { name: binding } },
            {
              method: "Page.addScriptToEvaluateOnNewDocument",
              params: { source: script, runImmediately: true },
            },
            { method: "Runtime.enable", params: {} },
          ] satisfies ReadonlyArray<PageCommand>
        ).map((command) => reach.send(session, command)),
      );

    reach.bound(binding);
    const stop = reach.listen({
      event: (session, method, params) => {
        if (method === "Runtime.executionContextsCleared" && session === "") {
          // The page has a new document, and its frames with it.
          update(() => {
            unavailable = false;
            refused = false;
            licensed = false;
          });
          return;
        }
        if (method !== "Runtime.bindingCalled") return;
        const called = Option.getOrUndefined(decodeBinding(params));
        if (called === undefined || called.name !== binding) return;
        if (called.payload.length > MAX_CALL_LENGTH || !options.counts()) return;
        const call = Option.getOrUndefined(decodeCall(called.payload.split(" ")));
        if (call !== undefined) take(call[1]);
      },
      joined: (frame) => {
        // Sent before the frame is let run: its session takes commands in order.
        void install(frame);
        reach.release(frame);
      },
      left: ignore,
    });
    yield* Effect.addFinalizer(() => Effect.sync(stop));
    yield* Effect.promise(() => install(""));
    return { failure };
  });
