// SPDX-License-Identifier: AGPL-3.0-or-later
import type { PageCommand, PageReach } from "@j3-bots/browser";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import type { WebContents } from "electron";

// What a tab's page was given since it loaded, which it would not have again
// if it opened anew: such a tab never sleeps (sleep.ts). What someone wrote,
// pasted or dropped, in it or in any frame within it, as in Chrome, is heard
// as it happens, since a field may not show it later: a form a script draws
// (React's, for one) keeps each field's starting value equal to what was
// typed. The page tells that something changed, never what it holds. And the
// form it is the answer to, which is not sent again.

/** The isolated world it listens in, which the page's own scripts cannot see. */
const WORLD = "j3-page-edits";
const BINDING = "j3PageEdited";
/** What the page tells of something someone dropped on it. */
const DROPPED = "dropped";

/**
 * Any `input` counts, a script's too: a bot's fill sends one no key made. An editor that draws
 * what it is given by itself cancels what comes before it, and has none. A document a script
 * opens again to write it whole, as an editor writes its frame, loses its listeners, and gets new
 * children: it listens again then.
 */
const SCRIPT = `(() => {
  const say = () => ${BINDING}("");
  const dropped = (event) => ${BINDING}(event.isTrusted ? "${DROPPED}" : "");
  const hear = () => {
    for (const type of ["beforeinput", "input", "paste"])
      addEventListener(type, say, { capture: true, once: true });
    addEventListener("drop", dropped, { capture: true });
  };
  hear();
  new MutationObserver(hear).observe(document, { childList: true });
})();`;

const decodeCalled = Schema.decodeUnknownOption(
  Schema.Struct({ name: Schema.Literal(BINDING), payload: Schema.String }),
);
/** A request the page's next document is the answer to; told again for each redirect. */
const decodeRequest = Schema.decodeUnknownOption(
  Schema.Struct({
    type: Schema.Literal("Document"),
    loaderId: Schema.String,
    request: Schema.Struct({ method: Schema.String }),
  }),
);
/** The document a frame came to. */
const decodeCame = Schema.decodeUnknownOption(
  Schema.Struct({
    frame: Schema.Struct({ loaderId: Schema.String, parentId: Schema.optionalKey(Schema.String) }),
  }),
);

/** What a page was given. */
export interface PageEdits {
  /** Whether anyone wrote, pasted or dropped something in it. */
  readonly edited: () => boolean;
  /** Whether it is the answer to a form sent with a body (POST), which its address alone does not ask for. */
  readonly sent: () => boolean;
}

/** Listens to the page of `contents` for as long as the scope lives. */
export const watchPageEdits = (options: {
  readonly contents: WebContents;
  readonly reach: PageReach;
  /** The page there now is the answer to a form its opener sent. */
  readonly sent: boolean;
  /** Someone dropped something on the page: they used it, though no press of theirs says so. */
  readonly dropped: () => void;
}): Effect.Effect<PageEdits, never, Scope.Scope> =>
  Effect.gen(function* () {
    const { contents, reach } = options;
    let edited = false;
    let { sent } = options;
    /** The documents on their way that a form's body asked for. */
    const asked = new Set<string>();
    /** A page or a frame gone meanwhile ignores it. */
    const install = (session: string) =>
      Promise.allSettled(
        (
          [
            { method: "Page.enable", params: {} },
            { method: "Runtime.enable", params: {} },
            {
              method: "Runtime.addBinding",
              params: { name: BINDING, executionContextName: WORLD },
            },
            {
              method: "Page.addScriptToEvaluateOnNewDocument",
              params: { source: SCRIPT, worldName: WORLD, runImmediately: true },
            },
          ] satisfies ReadonlyArray<PageCommand>
        ).map((command) => reach.send(session, command)),
      );
    const onNavigate = () => {
      edited = false;
    };
    reach.bound(BINDING);
    const stop = reach.listen({
      event: (session, method, params) => {
        switch (method) {
          case "Runtime.bindingCalled": {
            const called = decodeCalled(params);
            if (Option.isNone(called)) return;
            edited = true;
            if (called.value.payload === DROPPED) options.dropped();
            return;
          }
          case "Network.requestWillBeSent": {
            const request = decodeRequest(params);
            if (session !== "" || Option.isNone(request)) return;
            if (request.value.request.method === "POST") asked.add(request.value.loaderId);
            else asked.delete(request.value.loaderId);
            return;
          }
          case "Page.frameNavigated": {
            const came = decodeCame(params);
            if (session !== "" || Option.isNone(came)) return;
            const { loaderId, parentId } = came.value.frame;
            if (parentId !== undefined) return;
            sent = asked.has(loaderId);
            asked.clear();
          }
        }
      },
      joined: (frame) => {
        // Sent before the frame is let run: its session takes commands in order.
        void install(frame);
        reach.release(frame);
      },
      left: () => undefined,
    });
    contents.on("did-navigate", onNavigate);
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        stop();
        if (!contents.isDestroyed()) contents.off("did-navigate", onNavigate);
      }),
    );
    yield* Effect.promise(() =>
      Promise.all([
        install(""),
        reach.send("", { method: "Network.enable", params: {} }).catch(() => undefined),
      ]),
    );
    return { edited: () => edited, sent: () => sent };
  });
