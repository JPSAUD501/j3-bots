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

/** The isolated world a blocked window is asked for again in, by its name. */
const WORLD = "j3-popups";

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
  /**
   * How it is asked for again: the script, and the world it runs in, in the document that asked.
   * `null` while it cannot be.
   */
  again: {
    readonly url: string;
    readonly session: string;
    readonly world: number;
    readonly script: string;
  } | null;
}

const decodeWorld = Schema.decodeUnknownOption(Schema.Struct({ executionContextId: Schema.Int }));
const decodeSession = Schema.decodeUnknownOption(Schema.Struct({ sessionId: Schema.String }));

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
    // Only the document that asked can ask again: once it goes, no one can.
    const heard = (_event: Electron.Event, method: string, params: unknown, session: string) => {
      const world =
        method === "Runtime.executionContextDestroyed"
          ? Option.getOrNull(decodeWorld(params))
          : null;
      const left =
        method === "Target.detachedFromTarget"
          ? Option.getOrNull(decodeSession(params))?.sessionId
          : method === "Runtime.executionContextsCleared"
            ? session
            : undefined;
      const gone = popups.filter(
        ({ again }) =>
          again !== null &&
          (again.session === left ||
            (again.session === session && again.world === world?.executionContextId)),
      );
      if (gone.length === 0) return;
      for (const popup of gone) popup.again = null;
      options.changed();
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
      const popup: Held = {
        id: Buffer.from(SecureRandom.randomBytesUnsafe(12)).toString("base64url"),
        again: null,
      };
      popups.push(popup);
      options.changed();
      // One its page meant to write in has nothing to open on its own. A form is not sent again:
      // only its page could, and the browser would send it with the cookies of the site it goes to.
      if (by === null || asked.postBody != null || asked.url === "about:blank") return false;
      const { debugger: cdp } = page.contents;
      const { session, noopener } = by;
      const send = (method: string, params: object): Promise<unknown> =>
        cdp.sendCommand(method, params, session === "" ? undefined : session);
      const find = async () => {
        const tree = Option.getOrNull(decodeFrameTree(await send("Page.getFrameTree", {})));
        const frameId = tree === null ? null : askingFrame(tree.frameTree, asked.referrer.url);
        if (frameId === null) return;
        const world = decodeWorld(
          await send("Page.createIsolatedWorld", { frameId, worldName: WORLD }),
        );
        if (Option.isNone(world)) return;
        popup.again = {
          url: asked.url,
          session,
          world: world.value.executionContextId,
          script: asksAgain(asked, noopener),
        };
        options.changed();
      };
      // Its frame went meanwhile, and it stays one no one can ask for.
      find().catch(() => undefined);
      return false;
    },
    blocked: (ref) =>
      held.get(ref)?.popups.map(({ id, again }) => ({
        id,
        url: again?.url.slice(0, 8192) ?? "",
      })) ?? [],
    take: (ref, id) => {
      const known = held.get(ref);
      const popup = known?.popups.find((each) => each.id === id);
      if (known === undefined || popup === undefined || popup.again === null) return null;
      const { session, world, script } = popup.again;
      known.popups.splice(known.popups.indexOf(popup), 1);
      options.changed();
      return () =>
        known.contents.debugger
          .sendCommand(
            "Runtime.evaluate",
            { expression: script, contextId: world, userGesture: true },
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
