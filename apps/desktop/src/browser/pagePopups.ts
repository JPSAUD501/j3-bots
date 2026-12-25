// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserTabRef } from "@j3-bots/contracts";
import { type BlockedPopup, MAX_BLOCKED_POPUPS } from "@j3-bots/desktop-bridge";
import * as SecureRandom from "effect/crypto/SecureRandom";
import type { HandlerDetails, LoadURLOptions, WebContents } from "electron";
import type { TabPage } from "./tab.ts";

// The windows the pages of the desktop's browser open. As in Chrome, one that
// neither the person nor a bot's action led is blocked, unless the person
// allowed the site's: its address waits in the tab, which shows the icon for
// it, until the page goes. One the person led that asks for a size opens as a
// window of its own; any other is a tab.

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

/** A blocked pop-up as it opens: where it goes, and as whom, as its page asked. */
export interface HeldPopup {
  readonly to: string;
  readonly load: LoadURLOptions;
  /** What its page asked a window of its own by, to open it by again; `null` for a tab, or a form's. */
  readonly window: { readonly name: string; readonly features: string } | null;
}

/** The script a page opens `popup` by, as it asked for its window. */
export const openingScript = (
  to: string,
  { name, features }: NonNullable<HeldPopup["window"]>,
): string => `window.open(${[to, name, features].map((each) => JSON.stringify(each)).join(",")});0`;

export interface PagePopups {
  /** Whether the window `page` opens now may open; one that may not is kept to open later. */
  readonly mayOpen: (page: TabPage, asked: HandlerDetails) => boolean;
  /** What the tab's page was not let open, the first blocked first. */
  readonly blocked: (ref: BrowserTabRef) => ReadonlyArray<BlockedPopup>;
  /** Takes the pop-up `id` from those blocked, to open it. */
  readonly take: (ref: BrowserTabRef, id: string) => HeldPopup | null;
  /** The tab's page is gone, and what it was not let open with it. */
  readonly closed: (ref: BrowserTabRef) => void;
}

const loadOf = ({ referrer, postBody }: HandlerDetails): LoadURLOptions => ({
  httpReferrer: referrer,
  ...(postBody == null
    ? {}
    : {
        postData: postBody.data,
        extraHeaders: `Content-Type: ${postBody.contentType}${
          postBody.boundary === undefined ? "" : `; boundary=${postBody.boundary}`
        }`,
      }),
});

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
      readonly popups: Array<BlockedPopup & HeldPopup>;
    }
  >();
  const closed = (ref: BrowserTabRef) => {
    if (held.delete(ref)) options.changed();
  };
  const heldBy = ({ ref, contents }: TabPage) => {
    const known = held.get(ref);
    if (known?.contents === contents) return known.popups;
    const popups: Array<BlockedPopup & HeldPopup> = [];
    held.set(ref, { contents, popups });
    contents.once("did-navigate", () => {
      if (held.get(ref)?.popups === popups) closed(ref);
    });
    return popups;
  };
  return {
    mayOpen: (page, asked) => {
      // Asked first, as each window's ask is told once.
      const led = page.opensLed(asked.url);
      if (led || options.allowed(page)) return true;
      const popups = heldBy(page);
      if (popups.length < MAX_BLOCKED_POPUPS) {
        popups.push({
          id: Buffer.from(SecureRandom.randomBytesUnsafe(12)).toString("base64url"),
          url: asked.url === "about:blank" ? "" : asked.url.slice(0, 8192),
          to: asked.url,
          load: loadOf(asked),
          window:
            asked.postBody != null || popupPlace(asked) === null
              ? null
              : { name: asked.frameName, features: asked.features },
        });
        options.changed();
      }
      return false;
    },
    blocked: (ref) => held.get(ref)?.popups.map(({ id, url }) => ({ id, url })) ?? [],
    take: (ref, id) => {
      const popups = held.get(ref)?.popups ?? [];
      const at = popups.findIndex((popup) => popup.id === id);
      const [popup] = at === -1 ? [] : popups.splice(at, 1);
      if (popup === undefined) return null;
      options.changed();
      return popup;
    },
    closed,
  };
};
