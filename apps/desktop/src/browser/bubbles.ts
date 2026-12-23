// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  BROWSER_BUBBLES,
  type BrowserBubble,
  type BrowserBubblePlacement,
  bubbleFrameName,
} from "@j3-bots/desktop-bridge";
import {
  type BrowserWindow,
  type HandlerDetails,
  type View,
  WebContentsView,
  type WindowOpenHandlerResponse,
} from "electron";

// The bubbles of a browser's window, over its tab: finding in the page, the
// zoom, what the site asks and the line about leaving full screen, as
// Chrome's lie over its page in widgets of their own. Nothing of the window's
// page can lie over a tab, whose view is above it, so each bubble is a view
// of its own laid over the tab's, and the page under it stays live: it
// scrolls to what is found, zooms as the zoom changes, and plays in full
// screen.
//
// The window's page opens each one itself, as a window of its own document
// (`window.open` of `about:blank`, under the bubble's name), and draws in it
// as in its own, with its own state, words and look; the app makes that
// window a view in the browser's window instead of a window on the screen
// (`createWindow`, Read in Electron's `lib/browser/guest-window-manager.ts`
// at main). A same-origin `about:blank` window opened that way stays in its
// opener's process, which can draw in it directly (Read in Electron's
// documentation of `window.open` at main): no page is loaded, and nothing more
// runs for it. The page says where each bubble goes and when it shows.

/** A browser's window's bubbles, while it is open. */
export interface WindowBubbles {
  /**
   * The window's page opens `details`: one of its bubbles, which becomes a
   * view over the tabs, hidden until the page places it, or `null` for
   * anything else.
   */
  readonly opened: (details: HandlerDetails) => WindowOpenHandlerResponse | null;
  /** Shows a bubble where the page asks, in its CSS pixels, or hides it. */
  readonly place: (placement: BrowserBubblePlacement) => void;
  /** Lays the bubbles back over the tabs, once a tab's view came into the window above them. */
  readonly raise: () => void;
  /** Closes every bubble: the window's page loads again, which opens its own. */
  readonly close: () => void;
}

export const makeWindowBubbles = (window: BrowserWindow): WindowBubbles => {
  const views = new Map<BrowserBubble, WebContentsView>();
  const bubbleNamed = (name: string) =>
    BROWSER_BUBBLES.find((bubble) => bubbleFrameName(bubble) === name) ?? null;
  const raise = () => {
    if (window.isDestroyed() || views.size === 0) return;
    const bubbles = new Set<View>(views.values());
    const children = window.contentView.children;
    const first = children.findIndex((child) => bubbles.has(child));
    // Already over everything else: nothing moves, so nothing is drawn again.
    if (first !== -1 && children.slice(first).every((child) => bubbles.has(child))) return;
    for (const view of views.values()) window.contentView.addChildView(view);
  };
  return {
    opened: ({ url, frameName }) => {
      const bubble = bubbleNamed(frameName);
      if (bubble === null || url !== "about:blank" || views.has(bubble)) return null;
      return {
        action: "allow",
        createWindow: (options) => {
          // The options carry the window's own contents, which the view must take.
          const view = new WebContentsView(options);
          view.setBackgroundColor("#00000000");
          view.setVisible(false);
          views.set(bubble, view);
          view.webContents.once("destroyed", () => {
            if (views.get(bubble) === view) views.delete(bubble);
            if (!window.isDestroyed()) window.contentView.removeChildView(view);
          });
          if (!window.isDestroyed()) window.contentView.addChildView(view);
          return view.webContents;
        },
      };
    },
    place: ({ bubble, bounds, focus }) => {
      const view = views.get(bubble);
      if (view === undefined || window.isDestroyed() || view.webContents.isDestroyed()) return;
      if (bounds === null) {
        // A bubble that had the keys gives them back to the window, not to nothing.
        const focused = view.webContents.isFocused();
        view.setVisible(false);
        if (focused) window.webContents.focus();
        return;
      }
      // The page's CSS pixels, in the window's own: the page may be zoomed, and the bubble is
      // drawn at its zoom.
      const scale = window.webContents.getZoomFactor();
      if (view.webContents.getZoomFactor() !== scale) view.webContents.setZoomFactor(scale);
      view.setBounds({
        x: Math.round(bounds.x * scale),
        y: Math.round(bounds.y * scale),
        width: Math.max(0, Math.round(bounds.width * scale)),
        height: Math.max(0, Math.round(bounds.height * scale)),
      });
      view.setVisible(true);
      raise();
      if (focus) view.webContents.focus();
    },
    raise,
    close: () => {
      for (const view of views.values()) {
        if (!view.webContents.isDestroyed()) view.webContents.close();
      }
    },
  };
};
