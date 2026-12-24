// SPDX-License-Identifier: AGPL-3.0-or-later
import type { PageCommand, PageReach } from "@j3-bots/browser";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import type { WebContents } from "electron";

// What a tab's page was given since it loaded, which it would not have again
// if it opened anew: such a tab never sleeps (sleep.ts). What someone wrote,
// pasted, dropped or picked a file for, in it or in any frame within it, as in
// Chrome, is heard as it happens, since a field may not show it later: a form a
// script draws (React's, for one) keeps each field's starting value equal to
// what was typed. The page tells that something changed, never what it holds.
// And the form it is the answer to, which is not sent again, and what it is
// still sending, which would be cut short.

/** The isolated world it listens in, which the page's own scripts cannot see. */
const WORLD = "j3-page-edits";
const BINDING = "j3PageEdited";
/** What the page tells of something someone dropped on it. */
const DROPPED = "dropped";

/**
 * Any `input` counts, a script's too: a bot's fill sends one no key made. An editor that draws
 * what it is given by itself cancels the event that brought it, and no `input` follows: what comes
 * before a change and a paste count by themselves, and a character's key once the page has
 * cancelled it, if it went to something to write in, as a terminal's hidden field: a site's
 * one-letter shortcuts, pressed anywhere else, write nothing. Ctrl and Alt together are AltGr. A
 * document a script opens again to write it whole, as an editor writes its frame, loses its
 * listeners, and gets new children: it listens again then.
 */
const SCRIPT = `(() => {
  const say = () => ${BINDING}("");
  const dropped = (event) => ${BINDING}(event.isTrusted ? "${DROPPED}" : "");
  const pressed = (event) => {
    if (!event.isTrusted || event.metaKey || event.ctrlKey !== event.altKey) return;
    if ([...event.key].length !== 1) return;
    const [target] = event.composedPath();
    if (!(target instanceof Element) || !target.matches(":read-write")) return;
    setTimeout(() => {
      if (event.defaultPrevented) say();
    });
  };
  const hear = () => {
    for (const type of ["beforeinput", "input", "paste"])
      addEventListener(type, say, { capture: true, once: true });
    for (const type of ["keydown", "keypress"])
      addEventListener(type, pressed, { capture: true, passive: true });
    addEventListener("drop", dropped, { capture: true });
  };
  hear();
  new MutationObserver(hear).observe(document, { childList: true });
})();`;

/** Run on the field of a file chooser, which the page may never put in its document. */
const HEAR_PICKED = `function () {
  this.addEventListener("change", () => ${BINDING}(""), { once: true });
}`;

/**
 * A body of up to this many characters, or bytes, is out as soon as it is asked for: a page that
 * waits for its site to answer one, as some do for news all day long, sends nothing meanwhile.
 */
const SENT_AT_ONCE = 64 * 1024;

const decodeCalled = Schema.decodeUnknownOption(
  Schema.Struct({ name: Schema.Literal(BINDING), payload: Schema.String }),
);
/** The headers a request went with, told once it is on its way. */
const decodeWent = Schema.decodeUnknownOption(
  Schema.Struct({
    requestId: Schema.String,
    headers: Schema.Record(Schema.String, Schema.String),
  }),
);
/** The length of a body of a length told before it, in bytes. */
const lengthIn = (headers: Readonly<Record<string, string>>) => {
  const told = Object.entries(headers).find(([name]) => name.toLowerCase() === "content-length");
  return told === undefined ? null : Number(told[1]);
};
/** A request of the page's; told again for each redirect. */
const decodeRequest = Schema.decodeUnknownOption(
  Schema.Struct({
    requestId: Schema.String,
    loaderId: Schema.String,
    frameId: Schema.optionalKey(Schema.String),
    type: Schema.optionalKey(Schema.String),
    request: Schema.Struct({
      method: Schema.String,
      hasPostData: Schema.optionalKey(Schema.Boolean),
      /**
       * Left out of a body with a file or a `Blob` in it, and of a copied request's, whose
       * length its headers tell (**Verified** on Linux, Electron 44).
       */
      postData: Schema.optionalKey(Schema.String),
    }),
  }),
);
const decodeAnswered = Schema.decodeUnknownOption(Schema.Struct({ requestId: Schema.String }));
/** The document a frame came to. */
const decodeCame = Schema.decodeUnknownOption(
  Schema.Struct({
    frame: Schema.Struct({
      id: Schema.String,
      loaderId: Schema.String,
      parentId: Schema.optionalKey(Schema.String),
    }),
  }),
);
const decodeFrameLeft = Schema.decodeUnknownOption(Schema.Struct({ frameId: Schema.String }));
const decodeChooser = Schema.decodeUnknownOption(
  Schema.Struct({ frameId: Schema.String, backendNodeId: Schema.Int }),
);
const decodeWorld = Schema.decodeUnknownOption(Schema.Struct({ executionContextId: Schema.Int }));
const decodeNode = Schema.decodeUnknownOption(
  Schema.Struct({ object: Schema.Struct({ objectId: Schema.String }) }),
);

/** A request with a body on its way out: the session that told of it, and the document it is of. */
interface Upload {
  readonly session: string;
  /** None for a worker's. */
  readonly frame: string | undefined;
  readonly loader: string;
}

/** What a page was given. */
export interface PageEdits {
  /** Whether anyone wrote, pasted or dropped something in it, or picked a file for it. */
  readonly edited: () => boolean;
  /** Whether it is the answer to a form sent with a body (POST), which its address alone does not ask for. */
  readonly sent: () => boolean;
  /** Whether it, or a frame in it, is still sending something, as a file, whatever began it. */
  readonly sending: () => boolean;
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
    /** The requests still sending what they carry. */
    const uploads = new Map<string, Upload>();
    const uploadOf = (session: string, request: string) => `${session} ${request}`;
    const endUploads = (gone: (upload: Upload) => boolean) => {
      for (const [id, upload] of uploads) if (gone(upload)) uploads.delete(id);
    };
    /** A page or a frame gone meanwhile ignores it. */
    const install = (session: string) =>
      Promise.allSettled(
        (
          [
            { method: "Page.enable", params: {} },
            { method: "Network.enable", params: {} },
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
    /** Hears whether a file is picked in the chooser a field of the page's just opened. */
    const hearPicked = async (
      session: string,
      chooser: { frameId: string; backendNodeId: number },
    ) => {
      const send = (method: string, params: object): Promise<unknown> =>
        contents.debugger.sendCommand(method, params, session === "" ? undefined : session);
      // The world of that name the frame has already.
      const world = decodeWorld(
        await send("Page.createIsolatedWorld", { frameId: chooser.frameId, worldName: WORLD }),
      );
      if (Option.isNone(world)) return;
      const { executionContextId } = world.value;
      const { backendNodeId } = chooser;
      const node = decodeNode(await send("DOM.resolveNode", { backendNodeId, executionContextId }));
      if (Option.isNone(node)) return;
      const { objectId } = node.value.object;
      await send("Runtime.callFunctionOn", { objectId, functionDeclaration: HEAR_PICKED });
      await send("Runtime.releaseObject", { objectId });
    };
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
          case "Page.fileChooserOpened": {
            const chooser = decodeChooser(params);
            // A page or a frame gone meanwhile takes no file.
            if (Option.isSome(chooser)) hearPicked(session, chooser.value).catch(() => undefined);
            return;
          }
          case "Network.requestWillBeSent": {
            const told = decodeRequest(params);
            if (Option.isNone(told)) return;
            const { requestId, loaderId, frameId, type, request } = told.value;
            const upload = uploadOf(session, requestId);
            if (
              request.hasPostData === true &&
              // `sendBeacon`, which goes on without the page.
              type !== "Ping" &&
              (request.postData === undefined || request.postData.length > SENT_AT_ONCE)
            )
              uploads.set(upload, { session, frame: frameId, loader: loaderId });
            else uploads.delete(upload);
            if (session !== "" || type !== "Document") return;
            if (request.method === "POST") asked.add(loaderId);
            else asked.delete(loaderId);
            return;
          }
          case "Network.requestWillBeSentExtraInfo": {
            const went = decodeWent(params);
            if (Option.isNone(went)) return;
            const length = lengthIn(went.value.headers);
            if (length !== null && length <= SENT_AT_ONCE)
              uploads.delete(uploadOf(session, went.value.requestId));
            return;
          }
          case "Network.responseReceived":
          case "Network.loadingFinished":
          case "Network.loadingFailed": {
            const answered = decodeAnswered(params);
            if (Option.isSome(answered))
              uploads.delete(uploadOf(session, answered.value.requestId));
            return;
          }
          case "Page.frameDetached": {
            const left = decodeFrameLeft(params);
            if (Option.isSome(left)) endUploads(({ frame }) => frame === left.value.frameId);
            return;
          }
          case "Page.frameNavigated": {
            const came = decodeCame(params);
            if (Option.isNone(came)) return;
            const { id, loaderId, parentId } = came.value.frame;
            const page = session === "" && parentId === undefined;
            endUploads(({ frame, loader }) => (page || frame === id) && loader !== loaderId);
            if (!page) return;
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
      // A worker's requests are told in a session of its own too.
      left: (gone) => endUploads(({ session }) => session === gone),
    });
    contents.on("did-navigate", onNavigate);
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        stop();
        if (!contents.isDestroyed()) contents.off("did-navigate", onNavigate);
      }),
    );
    yield* Effect.promise(() => install(""));
    return { edited: () => edited, sent: () => sent, sending: () => uploads.size > 0 };
  });
