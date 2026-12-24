// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { CDPSession } from "playwright-core";

// How a watch of the host's reaches a page's documents, in the page's own
// world or one apart, and those of each frame of another site in it, which
// Chromium runs in a process of its own: a script each document runs first,
// and a binding it tells the host through. The passkey watch (passkeys.ts) is
// one; the desktop's watches of protected video and of what is written in a
// page are others.

/** A command a watch sends a page or a frame, by its CDP name. */
export type PageCommand =
  | { readonly method: "Page.enable"; readonly params: Readonly<Record<string, never>> }
  | { readonly method: "Runtime.enable"; readonly params: Readonly<Record<string, never>> }
  | { readonly method: "Network.enable"; readonly params: Readonly<Record<string, never>> }
  | {
      readonly method: "Runtime.addBinding";
      readonly params: {
        readonly name: string;
        /** The isolated world alone that has it, by its name; every world of the page, left out. */
        readonly executionContextName?: string;
      };
    }
  | {
      readonly method: "Page.addScriptToEvaluateOnNewDocument";
      readonly params: {
        readonly source: string;
        readonly runImmediately: boolean;
        /** The isolated world it runs in, by its name; the page's own, left out. */
        readonly worldName?: string;
      };
    }
  | {
      readonly method: "Runtime.evaluate";
      readonly params: { readonly expression: string; readonly contextId: number };
    };

/** What a reach tells a watch of a page and its frames. */
export interface PageListener {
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
 * How a watch reaches a page and each frame of another site in it. The
 * host makes it, as only the host knows how its CDP reaches a frame.
 */
export interface PageReach {
  /** Sends a command to the page (`""`) or to a frame that joined. */
  readonly send: (session: string, command: PageCommand) => Promise<unknown>;
  /** Tells `listener` of the page and its frames until the returned function is called. */
  readonly listen: (listener: PageListener) => () => void;
  /**
   * Lets a frame that joined run, once the watch has sent it what it needs.
   * A reach whose frames run without it ignores it.
   */
  readonly release: (frame: string) => void;
  /**
   * The name of a watch's binding, told before the watch adds it: its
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
export const sessionReach = (cdp: CDPSession): PageReach => {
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
  const toPage = (command: PageCommand): Promise<unknown> => {
    switch (command.method) {
      case "Page.enable":
        return cdp.send("Page.enable");
      case "Runtime.enable":
        return cdp.send("Runtime.enable");
      case "Network.enable":
        return cdp.send("Network.enable");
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
