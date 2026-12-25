// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserTabRef } from "@j3-bots/contracts";
import { type BlockedPopup, MAX_BLOCKED_POPUPS } from "@j3-bots/desktop-bridge";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { HandlerDetails, WebContents } from "electron";
import { decodeFrameTree, type FrameNode } from "./frameTree.ts";
import type { TabPage, WindowAsked } from "./tab.ts";

// The windows the pages of the desktop's browser open. As in Chrome, one that
// neither the person nor a bot's action led is blocked, unless the person
// allowed the site's: its address waits in the tab, which shows the icon for
// it, until the page goes. Opened from there, the document that asked for it
// asks again, so it stays the one the window comes of: the browser opens none
// in its own name, which a site takes for the person's own visit. One the
// person led that asks for a size opens as a window of its own; any other is a
// tab.

/** The isolated world the blocked window `id` is asked for again in, by its name: one of its own. */
const worldOf = (id: string) => `j3-popup-${id}`;

/** Where a page asked for its window to be, and how large its page: what it left out is `null`. */
export interface PopupPlace {
  readonly width: number | null;
  readonly height: number | null;
  readonly x: number | null;
  readonly y: number | null;
}

/** The names each part of the place goes by in `window.open`'s features. */
const PLACE = {
  width: ["width", "innerwidth"],
  height: ["height", "innerheight"],
  x: ["left", "screenx"],
  y: ["top", "screeny"],
} as const;

/**
 * Where the window a page opens asks to be, or `null` for one that opens as a
 * tab. Chromium says which it is by the features (**verified** on Linux,
 * Electron 44: `new-window` for one that asks for a size, `foreground-tab`
 * for the others); a link opened with Shift is a `new-window` with none.
 */
export const popupPlace = ({
  disposition,
  features,
}: Pick<HandlerDetails, "disposition" | "features">): PopupPlace | null => {
  if (disposition !== "new-window" || features.trim() === "") return null;
  const asked = new Map(
    features
      .toLowerCase()
      .split(/[\s,]+/u)
      .flatMap((feature) => {
        const [name = "", value = ""] = feature.split("=");
        const number = Number.parseInt(value, 10);
        return Number.isFinite(number) ? [[name, number] as const] : [];
      }),
  );
  const read = (part: keyof typeof PLACE) =>
    PLACE[part].map((name) => asked.get(name)).find((value) => value !== undefined) ?? null;
  const size = (part: "width" | "height") => {
    const value = read(part);
    return value === null || value <= 0 ? null : value;
  };
  return { width: size("width"), height: size("height"), x: read("x"), y: read("y") };
};

/** A window that was not let open. */
interface Held {
  readonly id: string;
  readonly url: string;
  /** What asks for it again, run in the document that asked. */
  readonly script: string;
  /** The document that asked, or `null` once it is gone, or where nothing says which it is. */
  asker: {
    readonly session: string;
    /** The world the script runs in there, by the id Chromium gives no other: `null` until there is one. */
    readonly world: string | null;
  } | null;
}

const decodeMade = Schema.decodeUnknownOption(
  Schema.Struct({ context: Schema.Struct({ name: Schema.String, uniqueId: Schema.String }) }),
);
const decodeUnmade = Schema.decodeUnknownOption(
  Schema.Struct({ executionContextUniqueId: Schema.String }),
);
const decodeDetached = Schema.decodeUnknownOption(Schema.Struct({ sessionId: Schema.String }));

/** What the debugger names the origin of a document that is of no site, as a sandboxed frame's. */
const NO_ORIGIN = "://";

/**
 * The frame that asked for a window, of those `tree` has of its process, or
 * `null` where it is not sure. The window's `referrer` has the origin of the
 * document that asked, or is empty where that keeps it to itself, as one of no
 * site always does (**verified** on Linux, Electron 44).
 */
const askingFrame = (tree: FrameNode, referrer: string): string | null => {
  const frames = (node: FrameNode): ReadonlyArray<FrameNode["frame"]> => [
    node.frame,
    ...(node.childFrames ?? []).flatMap(frames),
  ];
  const origin = URL.parse(referrer)?.origin;
  const may = frames(tree).filter(
    ({ securityOrigin }) => origin === undefined || securityOrigin === origin,
  );
  const [first] = may;
  if (first === undefined) return null;
  // Frames of one origin can each act as the other; two of no site are of two.
  return may.length === 1 ||
    (first.securityOrigin !== NO_ORIGIN &&
      may.every(({ securityOrigin }) => securityOrigin === first.securityOrigin))
    ? first.id
    : null;
};

/**
 * The script that asks for a window again as it was asked for, but for its
 * name: the browser asks in the person's name, and a name may be that of
 * another frame, which would take the page instead.
 */
const asksAgain = ({ url, features, referrer }: HandlerDetails, noopener: boolean) => {
  // A link asks for these by itself, and its window's features say neither.
  const kept = noopener ? [referrer.url === "" ? "noreferrer" : "noopener"] : [];
  const asked = [features, ...kept].filter((each) => each !== "").join(",");
  return `window.open(${[url, "_blank", asked].map((each) => JSON.stringify(each)).join(",")});0`;
};

export interface PagePopups {
  /** Whether the window `page` opens now may open; one that may not is kept to open later. */
  readonly mayOpen: (page: TabPage, asked: HandlerDetails, who: WindowAsked) => boolean;
  /** What the tab's page was not let open, the first blocked first. */
  readonly blocked: (ref: BrowserTabRef) => ReadonlyArray<BlockedPopup>;
  /** Takes the pop-up `id` from those blocked: what has the document that asked for it ask again. */
  readonly take: (ref: BrowserTabRef, id: string) => (() => Promise<void>) | null;
  /** The tab's page is gone, and what it was not let open with it. */
  readonly closed: (ref: BrowserTabRef) => void;
}

export const makePagePopups = (options: {
  /** Whether the person allowed the pop-ups of the site `page` is on. */
  readonly allowed: (page: TabPage) => boolean;
  /** What a tab lists changed. */
  readonly changed: () => void;
}): PagePopups => {
  const held = new Map<
    BrowserTabRef,
    {
      readonly contents: WebContents;
      readonly popups: Array<Held>;
      readonly stop: () => void;
    }
  >();
  const closed = (ref: BrowserTabRef) => {
    const known = held.get(ref);
    if (known === undefined) return;
    held.delete(ref);
    known.stop();
    options.changed();
  };
  const heldBy = ({ ref, contents }: TabPage) => {
    const known = held.get(ref);
    if (known?.contents === contents) return known.popups;
    known?.stop();
    const popups: Array<Held> = [];
    const heard = (_event: Electron.Event, method: string, params: unknown, session: string) => {
      const askers = popups.flatMap((popup) =>
        popup.asker === null ? [] : [{ popup, asker: popup.asker }],
      );
      if (method === "Runtime.executionContextCreated") {
        const made = Option.getOrNull(decodeMade(params))?.context;
        const its = askers.find(
          ({ popup, asker }) => asker.session === session && worldOf(popup.id) === made?.name,
        );
        if (made === undefined || its === undefined) return;
        its.popup.asker = { session, world: made.uniqueId };
        options.changed();
        return;
      }
      // Only the document that asked can ask again: once it goes, no one can. The debugger tells of
      // that before anything of the document that takes its place, in another process too, whose
      // frame and session stay the same (**verified** on Linux, Electron 44). Until the window's
      // world is made, any document of its process that goes may be the one that asked.
      const goes = ({ session: its, world }: NonNullable<Held["asker"]>) => {
        switch (method) {
          case "Target.detachedFromTarget":
            return Option.getOrNull(decodeDetached(params))?.sessionId === its;
          case "Runtime.executionContextsCleared":
            return session === its;
          case "Runtime.executionContextDestroyed":
            return (
              session === its &&
              (world === null ||
                Option.getOrNull(decodeUnmade(params))?.executionContextUniqueId === world)
            );
          case "Page.frameNavigated":
            return session === its && world === null;
          default:
            return false;
        }
      };
      const gone = askers.filter(({ asker }) => goes(asker));
      for (const { popup } of gone) popup.asker = null;
      if (gone.some(({ asker }) => asker.world !== null)) options.changed();
    };
    const navigated = () => closed(ref);
    contents.debugger.on("message", heard);
    contents.once("did-navigate", navigated);
    held.set(ref, {
      contents,
      popups,
      stop: () => {
        if (contents.isDestroyed()) return;
        contents.debugger.off("message", heard);
        contents.off("did-navigate", navigated);
      },
    });
    return popups;
  };
  return {
    mayOpen: (page, asked, { led, by }) => {
      if (led || options.allowed(page)) return true;
      const popups = heldBy(page);
      if (popups.length >= MAX_BLOCKED_POPUPS) return false;
      // One its page meant to write in has nothing to open on its own. A form is not sent again:
      // only its page could, and the browser would send it with the cookies of the site it goes to.
      const session =
        by === null || asked.postBody != null || asked.url === "about:blank" ? null : by.session;
      const popup: Held = {
        id: Buffer.from(SecureRandom.randomBytesUnsafe(12)).toString("base64url"),
        url: asked.url,
        script: asksAgain(asked, by?.noopener === true),
        asker: session === null ? null : { session, world: null },
      };
      popups.push(popup);
      options.changed();
      if (session === null) return false;
      const { debugger: cdp } = page.contents;
      const send = (method: string, params: object): Promise<unknown> =>
        cdp.sendCommand(method, params, session === "" ? undefined : session);
      const find = async () => {
        const tree = Option.getOrNull(decodeFrameTree(await send("Page.getFrameTree", {})));
        const frameId = tree === null ? null : askingFrame(tree.frameTree, asked.referrer.url);
        // Its document went while the page was busy: this tree is of what came after.
        if (frameId === null || popup.asker === null) return;
        await send("Page.createIsolatedWorld", { frameId, worldName: worldOf(popup.id) });
      };
      // Its frame went meanwhile, and it stays one no one can ask for.
      find().catch(() => undefined);
      return false;
    },
    blocked: (ref) =>
      held.get(ref)?.popups.map(({ id, url, asker }) => ({
        id,
        url: asker === null || asker.world === null ? "" : url.slice(0, 8192),
      })) ?? [],
    take: (ref, id) => {
      const known = held.get(ref);
      const popup = known?.popups.find((each) => each.id === id);
      if (known === undefined || popup === undefined || popup.asker === null) return null;
      const { session, world } = popup.asker;
      if (world === null) return null;
      known.popups.splice(known.popups.indexOf(popup), 1);
      options.changed();
      return () =>
        known.contents.debugger
          .sendCommand(
            "Runtime.evaluate",
            // By the world's unique id: a command a busy frame has not answered goes on to the
            // document that takes its place, where a plain id may be another world's.
            { expression: popup.script, uniqueContextId: world, userGesture: true },
            session === "" ? undefined : session,
          )
          // Its document went as the person asked.
          .then(
            () => undefined,
            () => undefined,
          );
    },
    closed,
  };
};
