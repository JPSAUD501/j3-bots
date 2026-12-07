// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics globalTimers:off -- the bubble's own delays, as Chrome's, outside any Effect program.
import type { BrowserTabRef } from "@j3-bots/contracts";
import type { OverlayLook } from "@j3-bots/desktop-bridge";
import { type BaseWindow, type Rectangle, WebContentsView } from "electron";
import { linkShown } from "./address.ts";

// A link's address at the foot of the page while the pointer is on the link,
// or the keys' focus is, as Chrome's status bubble shows it (Read in
// Chromium's `status_bubble_views.cc` at b39e1e15): it comes 80 ms after the
// pointer reaches a link, fading in over 120 ms, and goes 250 ms after it
// leaves, fading out over 200 ms; a pointer coming within 20 px of it moves
// it to the other corner. It is a third of the page wide, and as wide as the
// page once the pointer stays on the same link for 1.6 s. Chrome first pushes
// it down past the window's foot, and moves it aside only where the screen
// ends there; a view of the window's cannot leave the window, so it moves
// aside at once. Chrome also shows a page's load state there ("Waiting for
// example.com…"), which Electron does not tell (Read in Electron 44.10.1's
// API: no `WebContents` load state), so the bubble shows only links.
//
// Nothing of the window's page reaches over a tab, so the bubble is a view of
// its own laid over the tab's, as the list under a field is: a page of the
// app's making, whose policy lets no script run, in the look of the app's
// menus. Its text and look are an inserted style, the text shown through
// `content`, so the page never loads again as they change, and it asks for
// the width its text takes (`enablePreferredSizeMode`). It is taken off the
// window while it shows nothing, so it never stands in the way of a click.

const SHOW_DELAY_MS = 80;
const HIDE_DELAY_MS = 250;
const SHOW_FADE_MS = 120;
const HIDE_FADE_MS = 200;
const EXPAND_AFTER_MS = 1_600;
/** How near the pointer comes before the bubble moves aside, in the tab's pixels. */
const MOUSE_PADDING = 20;
/** The bubble's height and the space either side of its text, in the app's CSS pixels. */
const HEIGHT = 22;
const PAD = 6;
/** A pointer that reached the bubble moves it once: the moves that came with it, while it moved, do not. */
const DODGE_MS = 200;

/** The look of a window whose page has not said its own yet: the system's colors. */
const SYSTEM_LOOK: OverlayLook = {
  background: "Canvas",
  foreground: "CanvasText",
  muted: "GrayText",
  highlight: "Highlight",
  highlightForeground: "HighlightText",
  border: "GrayText",
  font: "system-ui",
  radius: "8px",
};

/** `text` as a CSS string. */
const cssString = (text: string) => `"${text.replace(/[\\"]/g, "\\$&").replace(/[\n\r\f]/g, " ")}"`;

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><style>
:root{color-scheme:light dark}
html,body{margin:0;background:transparent;overflow:hidden}
p{box-sizing:border-box;margin:0;height:${HEIGHT}px;max-width:var(--most);padding:0 ${PAD}px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;direction:ltr;unicode-bidi:isolate;font-size:12px;line-height:${HEIGHT - 1}px;border:1px solid;border-width:1px 1px 0 0;border-top-right-radius:4px;opacity:0;transition:opacity ${SHOW_FADE_MS}ms ease-out;-webkit-user-select:none;user-select:none;cursor:default}
p::before{content:var(--text)}
@media (prefers-reduced-motion: reduce){p{transition:none!important}}
</style></head><body><p aria-hidden="true"></p></body></html>`;

/** One window's bubble. */
interface Bubble {
  readonly window: BaseWindow;
  readonly view: WebContentsView;
  /** The tab whose link it shows, and the link; `null` while none. */
  tab: BrowserTabRef | null;
  url: string | null;
  /** On the window, faded in or fading. */
  attached: boolean;
  /** Faded in, or fading in. */
  shown: boolean;
  right: boolean;
  expanded: boolean;
  /** The width its page last asked for, in the window's pixels. */
  asked: number | null;
  /** Its page has loaded: a style inserted before would be lost with the blank page before it. */
  ready: boolean;
  style: string | null;
  /** A pointer that reached it moved it a moment ago. */
  dodging: boolean;
  /** The styles being put in, one after another. */
  styling: Promise<void>;
  timer: ReturnType<typeof setTimeout> | null;
  expandTimer: ReturnType<typeof setTimeout> | null;
}

interface StatusBubble {
  /** `tab`'s page has the pointer or the keys on the link to `url`, or on none (`""`). */
  readonly target: (tab: BrowserTabRef, url: string) => void;
  /** The pointer moved over `tab`'s page, at this point of it in its view's pixels. */
  readonly pointer: (tab: BrowserTabRef, x: number, y: number) => void;
  /** The tabs were drawn again: a bubble of a tab not shown goes, the others follow their tab. */
  readonly redraw: () => void;
  /** The window's page said the app's look. */
  readonly look: (look: OverlayLook) => void;
}

export const makeStatusBubble = (options: {
  /** The window that shows `tab` now, while it is open. */
  readonly window: (tab: BrowserTabRef) => BaseWindow | null;
  /** Where `tab`'s view is in its window, while it is drawn there. */
  readonly place: (tab: BrowserTabRef) => Rectangle | null;
  /** The zoom of the page of the window that shows `tab`: the bubble is drawn at the app's size. */
  readonly uiZoom: (tab: BrowserTabRef) => number;
}): StatusBubble => {
  const bubbles = new Map<BaseWindow, Bubble>();
  let look: OverlayLook = SYSTEM_LOOK;
  /** Where the pointer last was over a tab's page, so a bubble that comes under it comes aside. */
  let pointed: { readonly tab: BrowserTabRef; readonly x: number; readonly y: number } | null =
    null;

  const clearTimers = (bubble: Bubble) => {
    if (bubble.timer !== null) clearTimeout(bubble.timer);
    if (bubble.expandTimer !== null) clearTimeout(bubble.expandTimer);
    bubble.timer = null;
    bubble.expandTimer = null;
  };

  const detach = (bubble: Bubble) => {
    clearTimers(bubble);
    // Out at once, so it fades in again as it next comes.
    if (bubble.shown) {
      bubble.shown = false;
      restyle(bubble, true);
    }
    bubble.tab = null;
    bubble.url = null;
    if (!bubble.attached) return;
    bubble.attached = false;
    if (!bubble.window.isDestroyed()) bubble.window.contentView.removeChildView(bubble.view);
  };

  const bubbleOf = (window: BaseWindow): Bubble => {
    const held = bubbles.get(window);
    if (held !== undefined) return held;
    const view = new WebContentsView({
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webviewTag: false,
        spellcheck: false,
        enablePreferredSizeMode: true,
      },
    });
    view.setBackgroundColor("#00000000");
    const contents = view.webContents;
    const bubble: Bubble = {
      window,
      view,
      tab: null,
      url: null,
      attached: false,
      shown: false,
      right: false,
      expanded: false,
      asked: null,
      ready: false,
      style: null,
      dodging: false,
      styling: Promise.resolve(),
      timer: null,
      expandTimer: null,
    };
    contents.on("will-navigate", (event) => event.preventDefault());
    contents.setWindowOpenHandler(() => ({ action: "deny" }));
    contents.on("preferred-size-changed", (_event, size) => {
      bubble.asked = size.width;
      place(bubble);
    });
    // A pointer that reaches the bubble before it moved aside moves it now.
    contents.on("before-mouse-event", (event, mouse) => {
      event.preventDefault();
      if (mouse.type !== "mouseMove" && mouse.type !== "mouseEnter") return;
      if (bubble.dodging) return;
      bubble.dodging = true;
      setTimeout(() => {
        bubble.dodging = false;
      }, DODGE_MS);
      bubble.right = !bubble.right;
      place(bubble);
      restyle(bubble);
    });
    contents.on("dom-ready", () => {
      bubble.ready = true;
      bubble.style = null;
      restyle(bubble);
    });
    void contents
      .loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(PAGE)}`)
      .catch(() => undefined);
    window.once("closed", () => {
      clearTimers(bubble);
      bubbles.delete(window);
      if (!contents.isDestroyed()) contents.close();
    });
    bubbles.set(window, bubble);
    return bubble;
  };

  /**
   * Sets the bubble's text, look, width, corner and opacity, each new style
   * in before the one it replaces goes, one after another. The look's values
   * are checked CSS values (`OverlayLook`), which cannot end a declaration.
   */
  const restyle = (bubble: Bubble, instant = false) => {
    const contents = bubble.view.webContents;
    const tab = bubble.tab;
    const page = tab === null ? null : options.place(tab);
    if (!bubble.ready || contents.isDestroyed() || tab === null || page === null) return;
    if (bubble.url === null) return;
    const most = Math.floor((bubble.expanded ? page.width : page.width / 3) / options.uiZoom(tab));
    const side = bubble.right
      ? "border-width:1px 0 0 1px;border-top-right-radius:0;border-top-left-radius:4px;"
      : "";
    const fade = instant
      ? "transition:none;"
      : bubble.shown
        ? ""
        : `transition-duration:${HIDE_FADE_MS}ms;`;
    const css = `:root{--text:${cssString(linkShown(bubble.url))};--most:${most}px}p{font-family:${look.font};background:${look.background};color:${look.foreground};border-color:${look.border};opacity:${bubble.shown ? 1 : 0};${fade}${side}}`;
    bubble.styling = bubble.styling
      .then(async () => {
        if (contents.isDestroyed()) return;
        const key = await contents.insertCSS(css);
        const before = bubble.style;
        bubble.style = key;
        if (before !== null) await contents.removeInsertedCSS(before);
      })
      // A bubble whose window closed meanwhile has no page to style.
      .catch(() => undefined);
  };

  /** Lays the bubble at its corner of its tab, at the width its page asked for. */
  const place = (bubble: Bubble) => {
    const tab = bubble.tab;
    const page = tab === null ? null : options.place(tab);
    if (tab === null || page === null || bubble.window.isDestroyed()) return;
    const height = Math.round(HEIGHT * options.uiZoom(tab));
    const most = bubble.expanded ? page.width : Math.floor(page.width / 3);
    const width = Math.max(1, Math.min(bubble.asked ?? most, most));
    const x = bubble.right ? page.x + page.width - width : page.x;
    bubble.view.setBounds({ x, y: page.y + page.height - height, width, height });
  };

  /** Whether the pointer is within reach of the bubble's place at the left, as Chrome measures it. */
  const near = (bubble: Bubble, tab: BrowserTabRef, page: Rectangle) => {
    if (pointed === null || pointed.tab !== tab) return false;
    const width = bubble.view.getBounds().width;
    const height = Math.round(HEIGHT * options.uiZoom(tab));
    return pointed.y > page.height - height - MOUSE_PADDING && pointed.x < width + MOUSE_PADDING;
  };

  const show = (bubble: Bubble) => {
    const tab = bubble.tab;
    const page = tab === null ? null : options.place(tab);
    bubble.timer = null;
    if (tab === null || page === null || bubble.window.isDestroyed()) return;
    bubble.view.webContents.setZoomFactor(options.uiZoom(tab));
    if (!bubble.attached) {
      bubble.attached = true;
      bubble.window.contentView.addChildView(bubble.view);
    }
    bubble.shown = true;
    place(bubble);
    // One that comes where the pointer is comes at the other corner.
    bubble.right = near(bubble, tab, page);
    place(bubble);
    restyle(bubble);
  };

  /** Fades the bubble out, and takes it off the window once it has. */
  const hide = (bubble: Bubble) => {
    if (!bubble.attached) {
      detach(bubble);
      return;
    }
    bubble.shown = false;
    restyle(bubble);
    bubble.timer = setTimeout(() => detach(bubble), HIDE_FADE_MS);
  };

  return {
    target: (tab, url) => {
      const window = options.window(tab);
      if (window === null) return;
      const bubble = bubbleOf(window);
      if (bubble.tab !== null && bubble.tab !== tab) detach(bubble);
      if (bubble.timer !== null) clearTimeout(bubble.timer);
      if (bubble.expandTimer !== null) clearTimeout(bubble.expandTimer);
      bubble.timer = null;
      bubble.expandTimer = null;
      if (url === "") {
        if (bubble.shown) bubble.timer = setTimeout(() => hide(bubble), HIDE_DELAY_MS);
        else detach(bubble);
        return;
      }
      if (!bubble.attached) bubble.expanded = false;
      bubble.tab = tab;
      bubble.url = url;
      bubble.expandTimer = setTimeout(() => {
        bubble.expandTimer = null;
        if (bubble.tab !== tab || bubble.url !== url || !bubble.shown) return;
        bubble.expanded = true;
        restyle(bubble);
        place(bubble);
      }, EXPAND_AFTER_MS);
      // Shown, or fading out: the new link at once. Otherwise once the pointer stays a moment.
      if (bubble.attached) show(bubble);
      else bubble.timer = setTimeout(() => show(bubble), SHOW_DELAY_MS);
    },
    pointer: (tab, x, y) => {
      pointed = { tab, x, y };
      const window = options.window(tab);
      const bubble = window === null ? undefined : bubbles.get(window);
      const page = options.place(tab);
      if (bubble === undefined || bubble.tab !== tab || !bubble.attached || page === null) return;
      const right = near(bubble, tab, page);
      if (right === bubble.right) return;
      bubble.right = right;
      place(bubble);
      restyle(bubble);
    },
    redraw: () => {
      for (const bubble of bubbles.values()) {
        const tab = bubble.tab;
        if (tab === null) continue;
        if (options.window(tab) !== bubble.window || options.place(tab) === null) {
          detach(bubble);
          continue;
        }
        if (!bubble.attached) continue;
        place(bubble);
        // Kept over the tab, which may have been laid on the window again.
        if (bubble.window.contentView.children.at(-1) !== bubble.view) {
          bubble.window.contentView.addChildView(bubble.view);
        }
      }
    },
    look: (next) => {
      look = next;
      for (const bubble of bubbles.values()) restyle(bubble);
    },
  };
};
