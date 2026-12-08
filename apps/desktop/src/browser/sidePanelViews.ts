// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserExtensionId } from "@j3-bots/contracts";
import type { BrowserWindowId } from "@j3-bots/desktop-bridge";
import type { ExtensionPanelPlacement } from "@j3-bots/desktop-bridge/extensions";
import { type BrowserWindow, type NativeImage, type Session, WebContentsView } from "electron";
import type { ShownPanel } from "./extensionApi/sidePanel.ts";

// The side panels' pages (`chrome.sidePanel`, decision 0168): each window's
// panel is a view of the shared tabs' session, laid over its window's page
// where that page draws the panel, as a tab's page is over the page area.
// While something of the window lies over it, the page draws a still picture
// of it instead, and the view steps aside, so the window's menus show over
// it. A panel's page stays as long as its panel does: the same panel on
// another tab keeps its page, as in Chrome.

/** Where a window's side panel is drawn now. */
interface PanelPlace {
  readonly window: BrowserWindow;
  /** The panel the window shows, or none. */
  readonly shown: ShownPanel | null;
  /** Where its page lays the panel out, as it last said (`null`: not yet, or nowhere). */
  readonly placement: ExtensionPanelPlacement | null;
}

export interface SidePanelViews {
  /** Draws the panel of the window `id` at its place, or takes it away. */
  readonly draw: (id: BrowserWindowId, place: PanelPlace) => void;
  /** The window `id` closed: its panel's page with it. */
  readonly closed: (id: BrowserWindowId) => void;
}

/** One window's panel, while it shows. */
interface Drawn {
  readonly key: string;
  readonly extension: BrowserExtensionId;
  readonly view: WebContentsView;
  readonly window: BrowserWindow;
  /** Whether its page draws a still of it now, and which covering that is, to tell it from a later one. */
  covered: boolean;
  coverings: number;
}

export const makeSidePanelViews = (options: {
  readonly shared: Session;
  /** Whether `url` is one of `extension`'s own pages, which the panel keeps to. */
  readonly ownPage: (extension: BrowserExtensionId, url: string) => boolean;
  /** Opens `url`, which the panel's page led to, in a new tab in front of the person. */
  readonly openTab: (url: string) => void;
  /** The still picture of `extension`'s panel, for `window`'s page to draw while it is covered. */
  readonly still: (
    window: BrowserWindow,
    still: { readonly extension: BrowserExtensionId; readonly image: string },
  ) => void;
}): SidePanelViews => {
  const drawn = new Map<BrowserWindowId, Drawn>();

  const close = (id: BrowserWindowId) => {
    const panel = drawn.get(id);
    if (panel === undefined) return;
    drawn.delete(id);
    if (!panel.window.isDestroyed()) panel.window.contentView.removeChildView(panel.view);
    if (!panel.view.webContents.isDestroyed()) panel.view.webContents.close();
  };

  const open = (id: BrowserWindowId, window: BrowserWindow, shown: ShownPanel): Drawn => {
    const view = new WebContentsView({
      webPreferences: {
        session: options.shared,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webviewTag: false,
      },
    });
    view.setVisible(false);
    const panel: Drawn = {
      key: shown.key,
      extension: shown.extension.id,
      view,
      window,
      covered: false,
      coverings: 0,
    };
    drawn.set(id, panel);
    const contents = view.webContents;
    const gone = () => {
      if (drawn.get(id) === panel) close(id);
    };
    contents.once("destroyed", gone);
    contents.once("render-process-gone", gone);
    // The panel stays its extension's: a link elsewhere opens as a tab of the person's.
    contents.on("will-navigate", (event, to) => {
      if (options.ownPage(panel.extension, to)) return;
      event.preventDefault();
      options.openTab(to);
    });
    contents.setWindowOpenHandler(({ url }) => {
      options.openTab(url);
      return { action: "deny" };
    });
    window.contentView.addChildView(view);
    contents.loadURL(shown.url).catch(gone);
    return panel;
  };

  /** Hands the page a still of the panel, then hides the view: the page never shows a hole. */
  const cover = (panel: Drawn) => {
    panel.covered = true;
    // A hidden view never paints, so it would give no picture: it is out of the way already. One
    // still loading may not have painted, and could keep its picture back for seconds: it steps
    // aside at once, with no picture.
    if (!panel.view.getVisible()) return;
    if (panel.view.webContents.isLoading()) {
      panel.view.setVisible(false);
      return;
    }
    const covering = ++panel.coverings;
    const stillCovered = () => panel.covered && panel.coverings === covering;
    const hide = () => {
      if (stillCovered() && !panel.view.webContents.isDestroyed()) panel.view.setVisible(false);
    };
    void panel.view.webContents.capturePage().then((image: NativeImage) => {
      if (!stillCovered() || panel.window.isDestroyed()) return;
      if (!image.isEmpty())
        options.still(panel.window, {
          extension: panel.extension,
          image: `data:image/jpeg;base64,${image.toJPEG(90).toString("base64")}`,
        });
      hide();
    }, hide);
  };

  return {
    draw: (id, { window, shown, placement }) => {
      const now = drawn.get(id);
      if (window.isDestroyed() || shown === null) {
        close(id);
        return;
      }
      if (now !== undefined && (now.key !== shown.key || now.window !== window)) close(id);
      const panel = drawn.get(id) ?? open(id, window, shown);
      const bounds = placement?.bounds ?? null;
      if (bounds === null || bounds.width <= 0 || bounds.height <= 0) {
        panel.covered = false;
        panel.view.setVisible(false);
        return;
      }
      if (placement?.covered === true) {
        if (!panel.covered) cover(panel);
        return;
      }
      panel.covered = false;
      // The page's CSS pixels, in the window's own: the page may be zoomed.
      const scale = window.webContents.getZoomFactor();
      panel.view.setBounds({
        x: Math.round(bounds.x * scale),
        y: Math.round(bounds.y * scale),
        width: Math.round(bounds.width * scale),
        height: Math.round(bounds.height * scale),
      });
      panel.view.setVisible(true);
    },
    closed: close,
  };
};
