// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserPasskey } from "@j3-bots/contracts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as Fiber from "effect/Fiber";
import * as FiberMap from "effect/FiberMap";
import * as Option from "effect/Option";
import * as Random from "effect/Random";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import type { CDPSession } from "playwright-core";

// A page's request for a passkey or a security key (WebAuthn), as the host
// sees it (decision 0145). Electron draws none of Chromium's own dialog for
// one, nor ends it at its time; headless Chrome has no authenticator at all.
// So the host learns of each request the page makes, says it waits, and ends
// it when the person cancels, when the page's own time is up, or at once
// where no one could answer it.

/**
 * What the host does with a request: lets it wait for the person at the
 * browser (`wait`, the desktop's), or tells the page no at once (`refuse`,
 * a browser with no authenticator, as the server's).
 */
export type PasskeyMode = "wait" | "refuse";

/** What the page tells the host, through the binding only its own script holds. */
const PasskeyCall = Schema.fromJsonString(
  Schema.Union([
    Schema.Struct({
      phase: Schema.Literal("open"),
      id: Schema.Int.check(Schema.isGreaterThan(0)),
      use: Schema.Literals(["sign-in", "register"]),
      timeout: Schema.NullOr(Schema.Finite),
    }),
    Schema.Struct({
      phase: Schema.Literal("closed"),
      id: Schema.Int.check(Schema.isGreaterThan(0)),
    }),
  ]),
);
const decodeCall = Schema.decodeUnknownOption(PasskeyCall);

/**
 * The script each document runs first, in the page's own world. It takes
 * the binding and removes it from the page's global before any of the
 * page's script runs, so only it can tell the host. It wraps
 * `navigator.credentials.get` and `create`: a call for a passkey goes on as
 * the page made it, with a signal of the host's beside the page's own, and
 * the host hears when it opens and when it ends. A call for anything else,
 * and a passkey offered in a field's suggestions (`mediation:
 * "conditional"`), which waits by design, pass untouched.
 *
 * The host ends a request through the one entry the script leaves, under a
 * name only the host knows: it ends a request of that document alone, as
 * the page's own signal could. The wrapped functions are not the browser's
 * own, and a page's script can tell; nothing pretends they are.
 */
const passkeyScript = (binding: string): string => `(() => {
  const name = ${JSON.stringify(binding)};
  const tell = globalThis[name];
  try { delete globalThis[name]; } catch {}
  if (typeof tell !== "function" || typeof CredentialsContainer !== "function") return;
  const proto = CredentialsContainer.prototype;
  const open = new Map();
  let count = 0;
  const refused = () => new DOMException(
    "The operation either timed out or was not allowed. See: https://www.w3.org/TR/webauthn-2/#sctn-privacy-considerations-client.",
    "NotAllowedError",
  );
  const watched = (use, original) => ({
    [use === "sign-in" ? "get" : "create"](options) {
      if (options === null || typeof options !== "object" || options.publicKey == null || options.mediation === "conditional") {
        return Reflect.apply(original, this, arguments);
      }
      const controller = new AbortController();
      const signal = options.signal instanceof AbortSignal
        ? AbortSignal.any([options.signal, controller.signal])
        : controller.signal;
      const asked = Reflect.apply(original, this, [{ ...options, signal }]);
      const id = ++count;
      const timeout = typeof options.publicKey.timeout === "number" ? options.publicKey.timeout : null;
      open.set(id, controller);
      tell(JSON.stringify({ phase: "open", id, use, timeout }));
      const closed = () => {
        open.delete(id);
        tell(JSON.stringify({ phase: "closed", id }));
      };
      asked.then(closed, closed);
      return asked;
    },
  })[use === "sign-in" ? "get" : "create"];
  for (const [key, use] of [["get", "sign-in"], ["create", "register"]]) {
    const original = proto[key];
    if (typeof original !== "function") continue;
    Object.defineProperty(proto, key, {
      value: watched(use, original),
      writable: true,
      enumerable: true,
      configurable: true,
    });
  }
  Object.defineProperty(proto, Symbol.for(name), {
    value: (id) => open.get(id)?.abort(refused()),
  });
})();`;

/** The expression that ends request `id` of the document whose context runs it. */
const endExpression = (binding: string, id: number) =>
  `CredentialsContainer.prototype[Symbol.for(${JSON.stringify(binding)})]?.(${String(id)})`;

/** The site a request comes from: its frame's origin's host, or nothing for an opaque one. */
const siteOf = (origin: string): string => {
  const parsed = URL.parse(origin);
  return parsed === null || (parsed.protocol !== "https:" && parsed.protocol !== "http:")
    ? ""
    : parsed.hostname.slice(0, 253);
};

/** One request the page made, while it is open. */
interface Open {
  readonly key: string;
  readonly context: number;
  readonly id: number;
  readonly use: BrowserPasskey["use"];
  readonly site: string;
  /** Ends the request at the page's own time, while it waits. */
  readonly timer: Fiber.Fiber<void> | null;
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

/**
 * Watches the passkey requests of the page `cdp` is a session of, for as
 * long as the scope lives. A document that loaded before is not watched:
 * its script ran before this one was given.
 */
export const watchPasskeys = (options: {
  readonly cdp: CDPSession;
  readonly mode: PasskeyMode;
}): Effect.Effect<PasskeyWatch, never, Scope.Scope> =>
  Effect.gen(function* () {
    const { cdp, mode } = options;
    // A name of this watch's own, so no page can count on one.
    const binding = `j3pk${(yield* Random.nextIntBetween(0, 0x7fffffff)).toString(36)}${(yield* Random.nextIntBetween(0, 0x7fffffff)).toString(36)}`;
    const origins = new Map<number, string>();
    const open = new Map<string, Open>();
    let refused: BrowserPasskey | null = null;
    const listeners = new Set<() => void>();
    const timed = yield* FiberMap.makeRuntime<never, string>();
    const changed = () => {
      for (const listener of listeners) listener();
    };

    const end = (request: Open) =>
      void cdp
        .send("Runtime.evaluate", {
          expression: endExpression(binding, request.id),
          contextId: request.context,
        })
        .catch(() => undefined);
    const forget = (key: string) => {
      const request = open.get(key);
      if (request === undefined) return false;
      request.timer?.interruptUnsafe();
      open.delete(key);
      return true;
    };

    const onBinding = (called: {
      readonly name: string;
      readonly payload: string;
      readonly executionContextId: number;
    }) => {
      if (called.name !== binding) return;
      const call = Option.getOrUndefined(decodeCall(called.payload));
      if (call === undefined) return;
      const context = called.executionContextId;
      const key = `${String(context)}:${String(call.id)}`;
      if (call.phase === "closed") {
        if (forget(key)) changed();
        return;
      }
      const site = siteOf(origins.get(context) ?? "");
      if (mode === "refuse") {
        refused = { use: call.use, site, status: "refused" };
        end({ key, context, id: call.id, use: call.use, site, timer: null });
        changed();
        return;
      }
      // The page's own time, which Electron does not end the request at.
      const timer =
        call.timeout !== null && call.timeout > 0
          ? timed(
              key,
              Effect.sleep(Duration.millis(call.timeout)).pipe(
                Effect.andThen(
                  Effect.sync(() => {
                    const request = open.get(key);
                    if (request !== undefined) end(request);
                  }),
                ),
              ),
            )
          : null;
      open.set(key, { key, context, id: call.id, use: call.use, site, timer });
      changed();
    };
    const onContextCreated = (created: {
      readonly context: { readonly id: number; readonly origin: string };
    }) => {
      origins.set(created.context.id, created.context.origin);
    };
    // A document that goes takes its requests with it.
    const onContextDestroyed = (destroyed: { readonly executionContextId: number }) => {
      origins.delete(destroyed.executionContextId);
      let any = false;
      for (const request of open.values()) {
        if (request.context === destroyed.executionContextId) any = forget(request.key) || any;
      }
      if (any) changed();
    };
    const onContextsCleared = () => {
      origins.clear();
      if (open.size === 0) return;
      for (const key of open.keys()) forget(key);
      changed();
    };

    cdp.on("Runtime.bindingCalled", onBinding);
    cdp.on("Runtime.executionContextCreated", onContextCreated);
    cdp.on("Runtime.executionContextDestroyed", onContextDestroyed);
    cdp.on("Runtime.executionContextsCleared", onContextsCleared);
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        cdp.off("Runtime.bindingCalled", onBinding);
        cdp.off("Runtime.executionContextCreated", onContextCreated);
        cdp.off("Runtime.executionContextDestroyed", onContextDestroyed);
        cdp.off("Runtime.executionContextsCleared", onContextsCleared);
        for (const key of open.keys()) forget(key);
        listeners.clear();
      }),
    );
    // The binding first: the script finds it on each new document's global.
    // A page closed meanwhile has no requests to watch.
    const sent = (run: () => Promise<unknown>) =>
      Effect.tryPromise({ try: run, catch: () => "closed" }).pipe(Effect.ignore);
    yield* sent(() => cdp.send("Runtime.addBinding", { name: binding }));
    yield* sent(() =>
      cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: passkeyScript(binding) }),
    );
    yield* sent(() => cdp.send("Runtime.enable"));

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
