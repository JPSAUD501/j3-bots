// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserPasskey } from "@j3-bots/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import type { CDPSession } from "playwright-core";

// A page's request for a passkey or a security key (WebAuthn), as the host
// sees it (decision 0145). Electron draws none of Chromium's own dialog for
// one; headless Chrome has no authenticator at all. So the host learns of
// each request the page makes, says it waits, and ends it when the person
// cancels, or at once where no one could answer it.

/**
 * What the host does with a request: lets it wait for the person at the
 * browser (`wait`, the desktop's), or tells the page no at once (`refuse`,
 * a browser with no authenticator, as the server's).
 */
export type PasskeyMode = "wait" | "refuse";

/** A command the watch sends a page or a frame, by its CDP name. */
export type PasskeyCommand =
  | { readonly method: "Page.enable"; readonly params: Readonly<Record<string, never>> }
  | { readonly method: "Runtime.enable"; readonly params: Readonly<Record<string, never>> }
  | { readonly method: "Runtime.addBinding"; readonly params: { readonly name: string } }
  | {
      readonly method: "Page.addScriptToEvaluateOnNewDocument";
      readonly params: { readonly source: string; readonly runImmediately: boolean };
    }
  | {
      readonly method: "Runtime.evaluate";
      readonly params: { readonly expression: string; readonly contextId: number };
    };

/** What a reach tells the watch of a page and its frames. */
export interface PasskeyListener {
  /** An event of the page's session (`""`) or of a frame's (its session id). */
  readonly event: (session: string, method: string, params: unknown) => void;
  /**
   * A frame of another site joined the page, or was there already: Chromium
   * runs it in a process of its own, which only its own session reaches.
   */
  readonly joined: (frame: string) => void;
  /** A frame that joined left the page. */
  readonly left: (frame: string) => void;
}

/**
 * How the watch reaches a page and each frame of another site in it. The
 * host makes it, as only the host knows how its CDP reaches a frame.
 */
export interface PasskeyReach {
  /** Sends a command to the page (`""`) or to a frame that joined. */
  readonly send: (session: string, command: PasskeyCommand) => Promise<unknown>;
  /** Tells `listener` of the page and its frames until the returned function is called. */
  readonly listen: (listener: PasskeyListener) => () => void;
  /**
   * Lets a frame that joined run, once the watch has sent it what it needs.
   * A reach whose frames run without it ignores it.
   */
  readonly release: (frame: string) => void;
  /**
   * The name of the watch's binding, told before the watch adds it: its
   * calls are the watch's alone. A reach whose CDP session another client
   * shares keeps them from that client.
   */
  readonly bound: (binding: string) => void;
}

const ignore = () => undefined;

/** A frame of another site joining a session of the watch's own. */
const decodeAttached = Schema.decodeUnknownOption(
  Schema.Struct({
    sessionId: Schema.String,
    targetInfo: Schema.Struct({ type: Schema.String }),
  }),
);
const decodeSession = Schema.decodeUnknownOption(Schema.Struct({ sessionId: Schema.String }));
const decodeReceived = Schema.decodeUnknownOption(
  Schema.Struct({ sessionId: Schema.String, message: Schema.String }),
);
/** A frame's event, as its session hands it on; its answers to commands have no method. */
const decodeFrameEvent = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({ method: Schema.String, params: Schema.optionalKey(Schema.Unknown) }),
  ),
);

/** Attaches to each frame of another site as it joins, and holds it until released. */
const ATTACH_FRAMES = {
  autoAttach: true,
  waitForDebuggerOnStart: true,
  // A session of Playwright's never hears a flattened child session of its
  // own (Read, playwright-core 1.64.1, `CRConnection._onMessage`): the
  // frames' messages come wrapped in the session's own events instead.
  flatten: false,
  filter: [{ type: "iframe", exclude: false }],
};

/** The session events a reach over a Playwright session hands on, the page's and its frames'. */
const SESSION_EVENTS = [
  "Runtime.bindingCalled",
  "Runtime.executionContextDestroyed",
  "Runtime.executionContextsCleared",
  "Target.attachedToTarget",
  "Target.detachedFromTarget",
  "Target.receivedMessageFromTarget",
] as const;

/**
 * The reach of a CDP session of a page that the watch may use alone, as the
 * server's: it attaches to each frame of another site itself, holds a new
 * one until the watch has set it up, and attaches to the frames within
 * each in turn.
 */
export const sessionReach = (cdp: CDPSession): PasskeyReach => {
  /** The session each frame joined through: the page's (`""`), or a frame's. */
  const parents = new Map<string, string>();
  let sequence = 0;
  const post = (session: string, method: string, params: object): Promise<unknown> => {
    const parent = parents.get(session);
    if (parent === undefined) return Promise.reject(new Error("The frame left the page."));
    const message = JSON.stringify({ id: ++sequence, method, params });
    return parent === ""
      ? cdp.send("Target.sendMessageToTarget", { sessionId: session, message })
      : post(parent, "Target.sendMessageToTarget", { sessionId: session, message });
  };
  const toPage = (command: PasskeyCommand): Promise<unknown> => {
    switch (command.method) {
      case "Page.enable":
        return cdp.send("Page.enable");
      case "Runtime.enable":
        return cdp.send("Runtime.enable");
      case "Runtime.addBinding":
        return cdp.send("Runtime.addBinding", command.params);
      case "Page.addScriptToEvaluateOnNewDocument":
        return cdp.send("Page.addScriptToEvaluateOnNewDocument", command.params);
      case "Runtime.evaluate":
        return cdp.send("Runtime.evaluate", command.params);
    }
  };
  return {
    send: (session, command) =>
      session === "" ? toPage(command) : post(session, command.method, command.params),
    listen: (listener) => {
      /** A frame left, and the frames within it with it: their sessions went through its own. */
      const leave = (frame: string) => {
        parents.delete(frame);
        for (const [child, parent] of parents) if (parent === frame) leave(child);
        listener.left(frame);
      };
      const heard = (session: string, method: string, params: unknown) => {
        switch (method) {
          case "Target.receivedMessageFromTarget": {
            const received = Option.getOrUndefined(decodeReceived(params));
            if (received === undefined || !parents.has(received.sessionId)) return;
            const event = Option.getOrUndefined(decodeFrameEvent(received.message));
            if (event !== undefined) heard(received.sessionId, event.method, event.params);
            return;
          }
          case "Target.attachedToTarget": {
            const attached = Option.getOrUndefined(decodeAttached(params));
            if (attached === undefined || attached.targetInfo.type !== "iframe") return;
            parents.set(attached.sessionId, session);
            // The frames within it, before it runs.
            void post(attached.sessionId, "Target.setAutoAttach", ATTACH_FRAMES).catch(ignore);
            listener.joined(attached.sessionId);
            return;
          }
          case "Target.detachedFromTarget": {
            const detached = Option.getOrUndefined(decodeSession(params));
            if (detached === undefined || !parents.has(detached.sessionId)) return;
            leave(detached.sessionId);
            return;
          }
          default:
            listener.event(session, method, params);
        }
      };
      const handlers = SESSION_EVENTS.map((method) => {
        const handler = (params: unknown) => heard("", method, params);
        cdp.on(method, handler);
        return [method, handler] as const;
      });
      // The frames there now join at once, already running.
      void cdp.send("Target.setAutoAttach", ATTACH_FRAMES).catch(ignore);
      return () => {
        for (const [method, handler] of handlers) cdp.off(method, handler);
        void cdp
          .send("Target.setAutoAttach", { autoAttach: false, waitForDebuggerOnStart: false })
          .catch(ignore);
        for (const [frame, parent] of parents)
          if (parent === "")
            void cdp.send("Target.detachFromTarget", { sessionId: frame }).catch(ignore);
        parents.clear();
      };
    },
    release: (frame) => void post(frame, "Runtime.runIfWaitingForDebugger", {}).catch(ignore),
    // A binding's calls reach only the session that added it, the watch's own.
    bound: () => undefined,
  };
};

/** What Chromium tells a page whose request was cancelled or timed out, word for word. */
const REFUSAL =
  "The operation either timed out or was not allowed. See: https://www.w3.org/TR/webauthn-2/#sctn-privacy-considerations-client.";

/**
 * The script each document runs first, in the page's own world. It takes
 * the binding and removes it from the page's global before any of the
 * page's script runs; where a document had loaded before, at once. Only
 * the script holds it then, and what it tells the host starts with
 * `nonce`, which only the script knows. It wraps
 * `navigator.credentials.get` and `create` in a proxy of the browser's own,
 * with its name and length: the browser reads the page's options through a
 * view that hands it a signal of the host's beside the page's own, and the
 * host hears when a request for a passkey opens and when it ends. A call
 * for anything else, and a passkey offered in a field's suggestions
 * (`mediation: "conditional"`), which waits by design, go on as the page
 * made them. Where no one could answer (`refuse`), the script itself ends
 * a request as it opens, needing nothing of the page's nor of the host.
 *
 * The host ends a request by calling the wrapped `get` with `key`, which
 * only it and the script know: that ends a request of that document alone,
 * as the page's own signal could. The secrets are constants of the
 * script's alone, which no function's source holds, and the proxies'
 * handlers have no prototype, so a trap a page defines on
 * `Object.prototype` never runs with the browser's own function. The
 * script takes the built-ins it uses before the page's script runs, and
 * builds what it tells the host with none of them, so a page that
 * replaces one learns nothing it could tell the host. Its source shows as
 * a proxy's, `function () { [native code] }`, where the browser's names
 * the function: a page's script that looks can tell, and nothing pretends
 * otherwise.
 */
const passkeyScript = (options: {
  readonly binding: string;
  readonly nonce: string;
  readonly key: string;
  readonly mode: PasskeyMode;
}): string => `(() => {
  "use strict";
  const NONCE = ${JSON.stringify(options.nonce)};
  const KEY = ${JSON.stringify(options.key)};
  const REFUSE = ${JSON.stringify(options.mode === "refuse")};
  const tell = globalThis[${JSON.stringify(options.binding)}];
  try { delete globalThis[${JSON.stringify(options.binding)}]; } catch {}
  if (typeof tell !== "function" || typeof CredentialsContainer !== "function") return;
  const proto = CredentialsContainer.prototype;
  const place = location;
  const { apply, get } = Reflect;
  const Signal = AbortSignal;
  const any = Signal.any;
  const Controller = AbortController;
  const abort = Controller.prototype.abort;
  const signalOf = Object.getOwnPropertyDescriptor(Controller.prototype, "signal").get;
  const then = Promise.prototype.then;
  const Wrap = Proxy;
  const Refusal = DOMException;
  const open = { __proto__: null };
  let count = 0;
  const say = (text) => { try { tell(text); } catch {} };
  const refuse = (controller) =>
    apply(abort, controller, [new Refusal(${JSON.stringify(REFUSAL)}, "NotAllowedError")]);
  // What the browser reads of an options object: each member read once, as it reads it.
  const viewed = (value, read) =>
    value !== null && (typeof value === "object" || typeof value === "function")
      ? new Wrap({ __proto__: null }, { __proto__: null, get: (_, name) => read(name, get(value, name)) })
      : value;
  const watched = (use, original) => new Wrap(original, {
    __proto__: null,
    apply(target, self, args) {
      if (args.length === 2 && args[0] === KEY) {
        const controller = open[args[1]];
        if (controller !== undefined) refuse(controller);
        return undefined;
      }
      if (args.length === 0) return apply(target, self, args);
      const controller = new Controller();
      const ours = apply(signalOf, controller, []);
      let mediation;
      let keyed = false;
      args[0] = viewed(args[0], (name, value) => {
        if (name === "mediation") mediation = value;
        else if (name === "publicKey") keyed = value !== undefined && value !== null;
        else if (name === "signal") {
          if (value === undefined) return ours;
          // A signal of another frame's too; anything else, the browser refuses as it would.
          try { return apply(any, Signal, [[value, ours]]); } catch { return value; }
        }
        return value;
      });
      const asked = apply(target, self, args);
      if (!keyed || mediation === "conditional") return asked;
      const id = ++count;
      say(NONCE + " open " + id + " " + use + " " + place.origin);
      if (REFUSE) {
        refuse(controller);
        return asked;
      }
      open[id] = controller;
      const closed = () => {
        delete open[id];
        say(NONCE + " closed " + id);
      };
      apply(then, asked, [closed, closed]);
      return asked;
    },
  });
  const wrap = (name, use) => {
    const original = proto[name];
    if (typeof original !== "function") return;
    Object.defineProperty(proto, name, {
      value: watched(use, original),
      writable: true,
      enumerable: true,
      configurable: true,
    });
  };
  wrap("get", "sign-in");
  wrap("create", "register");
})();`;

/** What the script tells the host, at most: a request's number, what it is for, and its frame's origin. */
const MAX_CALL_LENGTH = 512;
/** Requests a document may have open at once; Chromium itself takes one per frame. */
const MAX_OPEN_PER_DOCUMENT = 8;

const RequestId = Schema.FiniteFromString.check(Schema.isInt(), Schema.isGreaterThan(0));

/** The site a request comes from: its frame's origin's host, or nothing for any other. */
const siteOf = (origin: string): string => {
  const parsed = URL.parse(origin);
  return parsed === null || (parsed.protocol !== "https:" && parsed.protocol !== "http:")
    ? ""
    : parsed.hostname.slice(0, 253);
};

/** One request a document made, while it is open. */
interface Open {
  readonly session: string;
  readonly context: number;
  readonly id: number;
  readonly use: BrowserPasskey["use"];
  readonly site: string;
}

/** What the driver has of a page's passkey requests. */
export interface PasskeyWatch {
  /** The request the page waits on now, the newest; else the last one refused in this document; else null. */
  readonly current: () => BrowserPasskey | null;
  /** Ends every request the page waits on, as the person's cancel in Chrome's dialog does. */
  readonly end: Effect.Effect<void>;
  /** The page has a new document: what was refused in the last one is no longer said. */
  readonly navigated: () => void;
  /** Calls `listener` whenever `current` may have changed, until the returned function is called. */
  readonly subscribe: (listener: () => void) => () => void;
}

/** Random text for a name or a secret: hex, as no page could guess it. */
const randomText = (bytes: number) =>
  Buffer.from(SecureRandom.randomBytesUnsafe(bytes)).toString("hex");

/**
 * Watches the passkey requests of a page and of the frames of other sites
 * in it, through `reach`, for as long as the scope lives. A document that
 * loaded before is watched from now; a request it made before is not, nor
 * one through a reference to `get` or `create` it took before.
 */
export const watchPasskeys = (options: {
  readonly reach: PasskeyReach;
  readonly mode: PasskeyMode;
}): Effect.Effect<PasskeyWatch, never, Scope.Scope> =>
  Effect.gen(function* () {
    const { reach, mode } = options;
    // Names and secrets of this watch's own, so no page can count on one.
    const binding = randomText(12);
    const nonce = randomText(16);
    const key = randomText(16);
    const script = passkeyScript({ binding, nonce, key, mode });
    const decodeCall = Schema.decodeUnknownOption(
      Schema.Union([
        Schema.Tuple([
          Schema.Literal(nonce),
          Schema.Literal("open"),
          RequestId,
          Schema.Literals(["sign-in", "register"]),
          Schema.String,
        ]),
        Schema.Tuple([Schema.Literal(nonce), Schema.Literal("closed"), RequestId]),
      ]),
    );
    const decodeBinding = Schema.decodeUnknownOption(
      Schema.Struct({
        name: Schema.String,
        payload: Schema.String,
        executionContextId: Schema.Number,
      }),
    );
    const decodeDestroyed = Schema.decodeUnknownOption(
      Schema.Struct({ executionContextId: Schema.Number }),
    );

    /** Open requests, by session, context and number. */
    const open = new Map<string, Open>();
    let refused: BrowserPasskey | null = null;
    const listeners = new Set<() => void>();
    const changed = () => {
      for (const listener of listeners) listener();
    };
    const keyOf = (session: string, context: number, id: number) =>
      `${session} ${String(context)} ${String(id)}`;

    const end = (request: Open) =>
      void reach
        .send(request.session, {
          method: "Runtime.evaluate",
          params: {
            expression: `CredentialsContainer.prototype.get(${JSON.stringify(key)}, ${String(request.id)})`,
            contextId: request.context,
          },
        })
        .catch(ignore);
    /** Forgets the requests `gone` picks; says so if any was open. */
    const forget = (gone: (request: Open) => boolean) => {
      let any = false;
      for (const [at, request] of open) {
        if (!gone(request)) continue;
        open.delete(at);
        any = true;
      }
      if (any) changed();
    };

    const onBinding = (session: string, params: unknown) => {
      const called = Option.getOrUndefined(decodeBinding(params));
      if (called === undefined || called.name !== binding) return;
      if (called.payload.length > MAX_CALL_LENGTH) return;
      const call = Option.getOrUndefined(decodeCall(called.payload.split(" ")));
      if (call === undefined) return;
      const context = called.executionContextId;
      if (call[1] === "closed") {
        const at = keyOf(session, context, call[2]);
        if (open.delete(at)) changed();
        return;
      }
      const [, , id, use, origin] = call;
      const request: Open = { session, context, id, use, site: siteOf(origin) };
      // The script has ended it already.
      if (mode === "refuse") {
        refused = { use, site: request.site, status: "refused" };
        changed();
        return;
      }
      let inDocument = 0;
      for (const each of open.values())
        if (each.session === session && each.context === context) inDocument += 1;
      if (inDocument >= MAX_OPEN_PER_DOCUMENT) return;
      open.set(keyOf(session, context, id), request);
      changed();
    };

    /** Sends a target what lets its documents tell the host; a page or a frame gone meanwhile ignores it. */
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
          ] satisfies ReadonlyArray<PasskeyCommand>
        ).map((command) => reach.send(session, command)),
      );

    reach.bound(binding);
    const stop = reach.listen({
      event: (session, method, params) => {
        switch (method) {
          case "Runtime.bindingCalled":
            onBinding(session, params);
            return;
          // A document that goes takes its requests with it.
          case "Runtime.executionContextDestroyed": {
            const destroyed = Option.getOrUndefined(decodeDestroyed(params));
            if (destroyed !== undefined)
              forget(
                (request) =>
                  request.session === session && request.context === destroyed.executionContextId,
              );
            return;
          }
          case "Runtime.executionContextsCleared":
            forget((request) => request.session === session);
            return;
        }
      },
      joined: (frame) => {
        // Sent before the frame is let run: its session takes commands in order.
        void install(frame);
        reach.release(frame);
      },
      left: (frame) => forget((request) => request.session === frame),
    });
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        stop();
        open.clear();
        listeners.clear();
      }),
    );
    yield* Effect.promise(() => install(""));

    return {
      current: () => {
        let newest: Open | undefined;
        for (const request of open.values()) newest = request;
        return newest === undefined
          ? refused
          : { use: newest.use, site: newest.site, status: "waiting" };
      },
      end: Effect.sync(() => {
        for (const request of open.values()) end(request);
      }),
      navigated: () => {
        if (refused === null) return;
        refused = null;
        changed();
      },
      subscribe: (listener) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    };
  });
