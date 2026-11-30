// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Rectangle, WebContentsView } from "electron";

// An extension's popup takes the size its page asks for, as Chrome's does.
//
// Electron reports the size a page asks for (`preferred-size-changed`, with
// `enablePreferredSizeMode`) as Blink measures it: the width the page needs at
// the least, which counts the page's vertical scrollbar while it has one, and
// the height of its content, both floored to whole pixels
// (`WebViewImpl::ContentsPreferredMinimumSize` and `UpdatePreferredSize`,
// **Read** at Chromium ceb0caaad899b1fa84dab5848551b2b568aacc6e). Sized to that
// as it is, a popup can chase its own scrollbar: at a scale such as 125% the
// floored height is a fraction short of the content, a scrollbar comes, the
// width grows by it, the content fits, the scrollbar goes, and the width
// shrinks back. Its left edge, under its button by its right one, jumps with
// it every frame. **Verified** with uBlock Origin Lite's popup on Electron
// 44.10.1 at 125%.
//
// Chrome sizes its own popups in the renderer instead, where Blink keeps both of
// the page's scrollbars off while its content fits, and turns one on only once
// its side's content is beyond the most the popup may take
// (`FrameViewAutoSizeInfo::AutoSizeIfNeeded`, **Read** at the same commit).
// Electron does not expose that sizing, so the popup does the same from outside
// its page: a style of the person's origin, which outranks the page's own,
// keeps the page's scrollbars off or on, and changes only when a side passes or
// comes back within its most. No scrollbar comes and goes with a size, so a size
// is settled at once.

interface PopupSize {
  readonly width: number;
  readonly height: number;
}

/** A popup's least and largest size, as Chrome bounds one: 25×25 to 800×600. */
const POPUP_MIN = 25;
const POPUP_MAX: PopupSize = { width: 800, height: 600 };

/** Which of the page's scrollbars are on: one only while its side's content is beyond the most. */
interface Scrolls {
  readonly x: boolean;
  readonly y: boolean;
}

// A side that scrolls has its scrollbar always, so the size it asks for does not depend on
// whether it is needed by a pixel. Across that side's bar, the other side scrolls if it must
// (`auto`): the bar takes a row of the popup's height, and the width is already at its most,
// so a scrollbar there cannot change the width it was measured at.
const ruleOf = ({ x, y }: Scrolls) =>
  `:root { overflow-x: ${x ? "scroll" : "hidden"} !important; overflow-y: ${y ? "scroll" : x ? "auto" : "hidden"} !important; }`;

/** Where a popup opens: under its button, its right edge at the button's, in its window's area. */
export interface PopupPlace {
  readonly right: number;
  readonly top: number;
  readonly area: () => PopupSize;
  /** It is shown, once. */
  readonly shown: () => void;
}

/**
 * Where a popup of `size` goes: under its button, its right edge at the
 * button's right one, as Chrome's, and in the window whatever it takes.
 */
const boundsOf = (size: PopupSize, place: PopupPlace, area: PopupSize): Rectangle => ({
  x: Math.min(Math.max(0, place.right - size.width), Math.max(0, area.width - size.width)),
  y: place.top,
  width: size.width,
  height: size.height,
});

/** The most a popup may take in `area` from `top` down. */
const mostIn = (area: PopupSize, top: number): PopupSize => ({
  width: Math.max(Math.min(POPUP_MAX.width, area.width), POPUP_MIN),
  height: Math.max(Math.min(POPUP_MAX.height, area.height - top), POPUP_MIN),
});

/**
 * Sizes and shows the popup in `view`, whose page asks for its size
 * (`enablePreferredSizeMode`), at `place`. It is shown once the style that
 * keeps its page's scrollbars off is in, at the first size its page asks for
 * from then, or at the least once its page has loaded and asked for none.
 */
export const fitPopup = (view: WebContentsView, place: PopupPlace): void => {
  const contents = view.webContents;
  let scrolls: Scrolls = { x: false, y: false };
  /** The key of the style in the page's document, once it is in. */
  let inserted: string | null = null;
  /** Each document of the popup's has a style of its own: a new one starts over. */
  let documents = 0;
  let styled = false;
  let loaded = false;
  let visible = false;
  /** The size the page last asked for. */
  let asked: PopupSize | null = null;
  let styling: Promise<void> = Promise.resolve();

  const show = () => {
    if (visible) return;
    visible = true;
    view.setVisible(true);
    place.shown();
  };

  const style = (want: Scrolls, document: number) => {
    styling = styling
      .then(async () => {
        if (document !== documents || contents.isDestroyed()) return;
        const key = await contents.insertCSS(ruleOf(want), { cssOrigin: "user" });
        const previous = inserted;
        inserted = key;
        // The new style is in before the old goes, so no frame has neither.
        if (previous !== null) await contents.removeInsertedCSS(previous);
      })
      // A popup closed meanwhile has no page to style.
      .catch(() => undefined);
    return styling;
  };

  const settle = () => {
    if (!styled || asked === null) return;
    const area = place.area();
    const most = mostIn(area, place.top);
    const want: Scrolls = { x: asked.width > most.width, y: asked.height > most.height };
    if (want.x !== scrolls.x || want.y !== scrolls.y) {
      scrolls = want;
      void style(want, documents);
    }
    const size = {
      width: Math.max(Math.min(asked.width, most.width), POPUP_MIN),
      height: Math.max(Math.min(asked.height, most.height), POPUP_MIN),
    };
    view.setBounds(boundsOf(size, place, area));
    show();
  };

  view.setVisible(false);
  view.setBounds(boundsOf({ width: POPUP_MIN, height: POPUP_MIN }, place, place.area()));
  contents.on("dom-ready", () => {
    documents += 1;
    const document = documents;
    styled = false;
    inserted = null;
    scrolls = { x: false, y: false };
    void style(scrolls, document).then(() => {
      if (document !== documents) return;
      styled = true;
      settle();
      if (loaded) show();
    });
  });
  contents.on("preferred-size-changed", (_event, size) => {
    asked = { width: size.width, height: size.height };
    settle();
  });
  contents.on("did-finish-load", () => {
    loaded = true;
    if (styled) show();
  });
};
