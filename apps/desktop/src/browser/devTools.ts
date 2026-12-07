// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserTabRef } from "@j3-bots/contracts";
import type { DevToolsDock } from "@j3-bots/desktop-bridge";
import { browserShortcutOf } from "@j3-bots/desktop-bridge/shortcuts";
import {
  BaseWindow,
  type NativeImage,
  type Rectangle,
  type WebContents,
  WebContentsView,
} from "electron";

// A tab's developer tools, docked as Chrome's are: beside the page on the
// right or the left, under it, or in a window of their own. Each tab's tools
// are Chromium's DevTools front end in a view of the browser's
// (`setDevToolsWebContents`), opened as Electron's "detach" mode opens
// them, so the front end draws no dock controls or close button of its own:
// the browser's menu moves them, and the keys that open them close them. The
// view goes where they are docked: into the tab's window, beside the tab, laid
// out where the window's page asks, or into a window of its own; moving it is
// moving the view, and the tools go on as they were.

/** How large a window of their own the tools open in. */
const OWN_WINDOW = { width: 960, height: 720 } as const;

interface Open {
  /** The tab's page, which the tools inspect. */
  readonly contents: WebContents;
  readonly view: WebContentsView;
  /** Closes the tools as the tab's page goes. */
  readonly gone: () => void;
  dock: DevToolsDock;
  /** The window the view is in now: the tab's, or its own. */
  home: BaseWindow | null;
  /** Their own window, while they are undocked. */
  own: BaseWindow | null;
  /** The view shows: a hidden one never paints, so it gives no picture. */
  shown: boolean;
}

export interface DevTools {
  /** Where `ref`'s tools are, while they are open. */
  readonly dockOf: (ref: BrowserTabRef) => DevToolsDock | null;
  /** Opens `ref`'s tools at `dock`, or brings them forward where they are. */
  readonly open: (ref: BrowserTabRef, contents: WebContents, dock: DevToolsDock) => void;
  /** Closes `ref`'s tools. */
  readonly close: (ref: BrowserTabRef) => void;
  /** Moves `ref`'s open tools to `dock`. */
  readonly dock: (ref: BrowserTabRef, dock: DevToolsDock) => void;
  /**
   * Shows `ref`'s docked tools in `at.window` at `at.bounds`, in the window's
   * own coordinates, or hides them (`null`). Tools in a window of their own stay there.
   */
  readonly place: (
    ref: BrowserTabRef,
    at: { readonly window: BaseWindow; readonly bounds: Rectangle } | null,
  ) => void;
  /** A picture of `ref`'s docked tools as they show, for a still; `null` for none, or while they are hidden. */
  readonly capture: (ref: BrowserTabRef) => Promise<NativeImage | null>;
  /**
   * `window` closes: the tools docked in it close with it, as Chrome's do with
   * their window, though its tabs stay open, hidden, for the bots on them.
   */
  readonly windowClosing: (window: BaseWindow) => void;
}

export const makeDevTools = (options: {
  /** A tab's tools opened, closed or moved: the windows hear of it. */
  readonly changed: () => void;
}): DevTools => {
  const open = new Map<BrowserTabRef, Open>();

  const show = (tools: Open, shown: boolean) => {
    tools.shown = shown;
    tools.view.setVisible(shown);
  };

  const leaveHome = (tools: Open) => {
    if (tools.home !== null && !tools.home.isDestroyed()) {
      tools.home.contentView.removeChildView(tools.view);
    }
    tools.home = null;
  };

  const moveTo = (tools: Open, window: BaseWindow) => {
    if (tools.home === window) return;
    leaveHome(tools);
    window.contentView.addChildView(tools.view);
    tools.home = window;
  };

  /** Their own window, which closing closes them. */
  const ownWindow = (ref: BrowserTabRef, tools: Open) => {
    const window = new BaseWindow({ ...OWN_WINDOW, title: tools.view.webContents.getTitle() });
    const fit = () => {
      const { width, height } = window.getContentBounds();
      tools.view.setBounds({ x: 0, y: 0, width, height });
    };
    window.on("resize", fit);
    // The front end names itself after the page it inspects, as Chrome's window is named.
    const named = (_event: unknown, title: string) => {
      if (!window.isDestroyed()) window.setTitle(title);
    };
    tools.view.webContents.on("page-title-updated", named);
    window.once("closed", () => {
      if (!tools.view.webContents.isDestroyed()) {
        tools.view.webContents.off("page-title-updated", named);
      }
      if (open.get(ref)?.own === window) close(ref);
    });
    tools.own = window;
    moveTo(tools, window);
    show(tools, true);
    fit();
  };

  const leaveOwnWindow = (tools: Open) => {
    const window = tools.own;
    tools.own = null;
    leaveHome(tools);
    if (window !== null && !window.isDestroyed()) window.destroy();
  };

  const close = (ref: BrowserTabRef) => {
    const tools = open.get(ref);
    if (tools === undefined) return;
    open.delete(ref);
    if (!tools.contents.isDestroyed()) tools.contents.off("destroyed", tools.gone);
    leaveOwnWindow(tools);
    // The front end's contents going is what ends the tools: Chromium detaches them from the
    // page, and the tab's `devtools-closed` follows (Read in Electron's
    // `inspectable_web_contents.cc`, `WebContentsDestroyed`).
    if (!tools.view.webContents.isDestroyed()) tools.view.webContents.close();
    options.changed();
  };

  return {
    dockOf: (ref) => open.get(ref)?.dock ?? null,
    open: (ref, contents, dock) => {
      const was = open.get(ref);
      if (was !== undefined) {
        if (was.own !== null && !was.own.isDestroyed()) was.own.focus();
        else if (!was.view.webContents.isDestroyed()) was.view.webContents.focus();
        return;
      }
      if (contents.isDestroyed()) return;
      const view = new WebContentsView();
      const gone = () => close(ref);
      const tools: Open = { contents, view, gone, dock, home: null, own: null, shown: false };
      open.set(ref, tools);
      // A front end that has never loaded anything, given before every opening: Electron keeps
      // the one it was given, and opens none of its own while it has one.
      contents.setDevToolsWebContents(view.webContents);
      contents.openDevTools({ mode: "detach", activate: true });
      view.webContents.once("destroyed", gone);
      // The keys that open them close them from within them too, as Chrome's.
      view.webContents.on("before-input-event", (event, input) => {
        if (input.type !== "keyDown") return;
        const pressed = {
          key: input.key,
          code: input.code,
          ctrl: input.control,
          meta: input.meta,
          shift: input.shift,
          alt: input.alt,
        };
        const mac = process.platform === "darwin";
        if (browserShortcutOf(pressed, { mac, loading: false }) !== "devTools") return;
        event.preventDefault();
        close(ref);
      });
      contents.once("destroyed", gone);
      if (dock === "undocked") ownWindow(ref, tools);
      else show(tools, false);
      options.changed();
    },
    close,
    dock: (ref, dock) => {
      const tools = open.get(ref);
      if (tools === undefined || tools.dock === dock) return;
      tools.dock = dock;
      if (dock === "undocked") ownWindow(ref, tools);
      else {
        leaveOwnWindow(tools);
        show(tools, false);
      }
      options.changed();
    },
    place: (ref, at) => {
      const tools = open.get(ref);
      if (tools === undefined || tools.dock === "undocked") return;
      if (at === null || at.window.isDestroyed()) {
        show(tools, false);
        return;
      }
      moveTo(tools, at.window);
      tools.view.setBounds(at.bounds);
      show(tools, true);
    },
    capture: (ref) => {
      const tools = open.get(ref);
      if (
        tools === undefined ||
        tools.dock === "undocked" ||
        tools.home === null ||
        !tools.shown ||
        tools.view.webContents.isDestroyed()
      )
        return Promise.resolve(null);
      return tools.view.webContents.capturePage().then(
        (image) => (image.isEmpty() ? null : image),
        () => null,
      );
    },
    windowClosing: (window) => {
      for (const [ref, tools] of open) {
        if (tools.own === null && tools.home === window) close(ref);
      }
    },
  };
};
