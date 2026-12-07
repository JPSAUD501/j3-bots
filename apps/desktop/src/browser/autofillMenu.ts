// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserTabRef } from "@j3-bots/contracts";
import type { AutofillKind, AutofillLook } from "@j3-bots/desktop-bridge";
import { type BaseWindow, type Input, WebContentsView, type WebContents } from "electron";
import type { FieldBox } from "./forms.ts";

// The list of saved addresses or cards under the field the person is in
// (decisions 0144 and 0146), as a browser's own autofill opens one: drawn over the tab, which
// keeps the keys. It is a view of its own laid over the tab's, since nothing
// of the window's page can lie over a tab: a page of the app's making, whose
// policy lets no script of its own run, in the colors the window's page sends. The down and up arrows,
// Enter and Escape typed in the tab move through it, pick a row and close
// it; a click on a row picks it. What a row names comes from the server
// through the window's page, and the row picked goes back the same way: the
// list holds no address.

/** The height of a row, and the list's padding, in the list's CSS pixels. */
const ROW = 32;
const PAD = 4;
/** The narrowest the list is, in its CSS pixels: a field narrower than it gets the list at this width. */
const MIN_WIDTH = 260;
/** Rows past these scroll. */
const MAX_ROWS = 6;

/** What a row links to: the list's script-free way to say which one the person clicked. */
const PICK = "j3-autofill:";

const escaped = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] ?? "",
  );

/** What each row of a list of `kind` shows before its line: a pin for an address, a card for a card, a key for a login, a lock for a new password. */
const ICONS: Readonly<Record<AutofillKind, string>> = {
  address:
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>',
  card: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="2.5" y="5" width="19" height="14" rx="2"/><path d="M2.5 10h19"/></svg>',
  login:
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="7.5" cy="15.5" r="4.5"/><path d="m10.7 12.3 9.8-9.8M17 6l2.5 2.5M14.5 8.5 17 11"/></svg>',
  newPassword:
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="4" y="10.5" width="16" height="10.5" rx="2"/><path d="M8 10.5V7a4 4 0 0 1 8 0v3.5"/></svg>',
};

/** The list's page: its rows as links, each with its kind's icon, in `look`. */
const pageOf = (
  rows: ReadonlyArray<string>,
  look: AutofillLook,
  label: string,
  kind: AutofillKind,
) => {
  const pin = ICONS[kind];
  const links = rows
    .map(
      (row, index) =>
        `<a role="option" href="${PICK}${index}" title="${escaped(row)}">${pin}<span>${escaped(row)}</span></a>`,
    )
    .join("");
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><style>
html,body{margin:0;height:100%;background:transparent;overflow:hidden}
nav{box-sizing:border-box;height:100%;padding:${PAD}px;overflow-y:auto;background:${look.background};color:${look.foreground};border:1px solid ${look.border};border-radius:${look.radius};font:13px/1.3 ${look.font};-webkit-user-select:none;user-select:none}
a{display:flex;align-items:center;gap:8px;height:${ROW}px;padding:0 8px;border-radius:4px;color:inherit;text-decoration:none;cursor:default;white-space:nowrap}
a svg{flex:none;color:${look.muted}}
a span{overflow:hidden;text-overflow:ellipsis}
a:hover{background:${look.highlight};color:${look.highlightForeground}}
a:hover svg{color:inherit}
</style></head><body><nav role="listbox" aria-label="${escaped(label)}">${links}</nav></body></html>`;
};

/** The list under one field. */
export interface AutofillMenu {
  /**
   * The person asked for the list of `kind` in `tab`'s field at `box`, in
   * the page's CSS pixels: a new ask, which `show` answers, or null while a
   * list for that field is shown already.
   */
  readonly asked: (tab: BrowserTabRef, box: FieldBox, kind: AutofillKind) => string | null;
  /** The window's page's rows for `ask`, drawn in `look`, if the field still asks. */
  readonly show: (ask: string, rows: ReadonlyArray<string>, look: AutofillLook) => void;
  /** Closes the list, if it is `tab`'s, or whichever is open. */
  readonly hide: (tab?: BrowserTabRef) => void;
  /** A key typed in `tab`'s page: whether the list took it, so the page does not. */
  readonly key: (tab: BrowserTabRef, input: Input) => boolean;
  /** `tab`'s page lost the keys: the list closes, unless the person went to the list. */
  readonly tabBlurred: (tab: BrowserTabRef) => void;
}

export const makeAutofillMenu = (options: {
  /** The browser's window that shows `tab`, and the tab's view and contents in it, if it shows there. */
  readonly window: (tab: BrowserTabRef) => BaseWindow | null;
  readonly tab: (
    tab: BrowserTabRef,
  ) => { readonly view: WebContentsView; readonly contents: WebContents } | null;
  /** The zoom of the page of the window that shows `tab`: the list is drawn at the size of the app's own menus. */
  readonly uiZoom: (tab: BrowserTabRef) => number;
  /** The words a list of `kind` is named by, for a screen reader. */
  readonly label: (kind: AutofillKind) => string;
  /** The person picked `row` of the list for `ask`. */
  readonly picked: (ask: string, tab: BrowserTabRef, row: number) => void;
  readonly mintId: () => string;
  /** Runs `then` once what happens now has settled, as the focus moving to another view. */
  readonly afterNow: (then: () => void) => void;
}): AutofillMenu => {
  /** The field that asked last, until it is answered or let go of. */
  let asking: {
    readonly ask: string;
    readonly tab: BrowserTabRef;
    readonly box: FieldBox;
    readonly kind: AutofillKind;
  } | null = null;
  let shown: {
    readonly ask: string;
    readonly tab: BrowserTabRef;
    readonly box: FieldBox;
    readonly view: WebContentsView;
    readonly window: BaseWindow;
    readonly rows: number;
    /** The row the arrows are on, and the style that marks it. */
    marked: number | null;
    markStyle: string | null;
  } | null = null;

  const hide = (tab?: BrowserTabRef) => {
    if (tab !== undefined && asking?.tab === tab) asking = null;
    if (tab === undefined) asking = null;
    const open = shown;
    if (open === null || (tab !== undefined && open.tab !== tab)) return;
    shown = null;
    if (!open.window.isDestroyed()) open.window.contentView.removeChildView(open.view);
    // Closed once the event that hid it is done: a pick hides it from inside its own
    // navigation, while the click that made it is still being delivered to it.
    options.afterNow(() => {
      if (!open.view.webContents.isDestroyed()) open.view.webContents.close();
    });
  };

  const mark = (row: number | null) => {
    const open = shown;
    if (open === null || open.view.webContents.isDestroyed()) return;
    const contents = open.view.webContents;
    const before = open.markStyle;
    open.marked = row;
    open.markStyle = null;
    if (before !== null) void contents.removeInsertedCSS(before).catch(() => undefined);
    if (row === null) return;
    const css = `a:nth-child(${row + 1}){background:var(--on-bg);color:var(--on-fg)}a:nth-child(${row + 1}) svg{color:inherit}`;
    void contents
      .insertCSS(css)
      .then((key) => {
        if (shown === open && open.marked === row) open.markStyle = key;
        else void contents.removeInsertedCSS(key).catch(() => undefined);
      })
      .catch(() => undefined);
    // In a world of its own, which the page's policy leaves be.
    void contents
      .executeJavaScriptInIsolatedWorld(1, [
        {
          code: `document.querySelector("a:nth-child(${row + 1})")?.scrollIntoView({block:"nearest"})`,
        },
      ])
      .catch(() => undefined);
  };

  const pick = (row: number) => {
    const open = shown;
    if (open === null || row < 0 || row >= open.rows) return;
    hide();
    // The person stays in the field the list was under: the page has the keys again.
    const tab = options.tab(open.tab);
    if (tab !== null && !tab.contents.isDestroyed()) tab.contents.focus();
    options.picked(open.ask, open.tab, row);
  };

  return {
    asked: (tab, box, kind) => {
      const same = (other: FieldBox) =>
        other.x === box.x &&
        other.y === box.y &&
        other.width === box.width &&
        other.height === box.height;
      if (shown !== null && shown.tab === tab && same(shown.box)) return null;
      hide();
      const ask = options.mintId();
      asking = { ask, tab, box, kind };
      return ask;
    },
    show: (ask, rows, look) => {
      const field = asking;
      if (field === null || field.ask !== ask) return;
      asking = null;
      const window = options.window(field.tab);
      const tab = options.tab(field.tab);
      if (window === null || window.isDestroyed() || tab === null || !tab.view.getVisible()) return;
      const page = tab.view.getBounds();
      const zoom = tab.contents.getZoomFactor();
      const ui = options.uiZoom(field.tab);
      const height = Math.round((Math.min(rows.length, MAX_ROWS) * ROW + PAD * 2 + 2) * ui);
      const width = Math.round(Math.max(field.box.width * zoom, MIN_WIDTH * ui));
      const fieldTop = page.y + field.box.y * zoom;
      const fieldBottom = fieldTop + field.box.height * zoom;
      const [areaWidth = 0] = window.getContentSize();
      // Under the field, or over it where the tab has no room below.
      const below = fieldBottom + 2 + height <= page.y + page.height;
      const y = Math.round(below ? fieldBottom + 2 : Math.max(page.y, fieldTop - 2 - height));
      const x = Math.round(Math.max(0, Math.min(page.x + field.box.x * zoom, areaWidth - width)));
      const view = new WebContentsView({
        webPreferences: {
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          webviewTag: false,
          spellcheck: false,
        },
      });
      view.setBackgroundColor("#00000000");
      view.setBounds({ x, y, width, height });
      const contents = view.webContents;
      contents.setZoomFactor(ui);
      // The page names nothing but its rows: any other navigation is refused.
      contents.on("will-navigate", (event, to) => {
        event.preventDefault();
        if (!to.startsWith(PICK)) return;
        const row = Number(to.slice(PICK.length));
        if (Number.isInteger(row)) pick(row);
      });
      contents.setWindowOpenHandler(() => ({ action: "deny" }));
      contents.on("blur", () => {
        if (shown?.view === view) hide();
      });
      shown = {
        ask,
        tab: field.tab,
        box: field.box,
        view,
        window,
        rows: rows.length,
        marked: null,
        markStyle: null,
      };
      const html = pageOf(rows, look, options.label(field.kind), field.kind).replace(
        "nav{",
        `:root{--on-bg:${look.highlight};--on-fg:${look.highlightForeground}}nav{`,
      );
      void contents
        .loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
        .catch(() => undefined);
      window.contentView.addChildView(view);
    },
    hide,
    key: (tab, input) => {
      const open = shown;
      if (open === null || open.tab !== tab || input.type !== "keyDown") return false;
      switch (input.key) {
        case "ArrowDown":
          mark(open.marked === null ? 0 : (open.marked + 1) % open.rows);
          return true;
        case "ArrowUp":
          mark(open.marked === null ? open.rows - 1 : (open.marked - 1 + open.rows) % open.rows);
          return true;
        case "Enter":
          if (open.marked === null) {
            hide();
            return false;
          }
          pick(open.marked);
          return true;
        case "Escape":
          hide();
          return true;
        case "Shift":
        case "Control":
        case "Alt":
        case "Meta":
          return false;
        default:
          // Typing goes to the field, as it would with no list: the list is for an empty start.
          hide();
          return false;
      }
    },
    tabBlurred: (tab) => {
      // Once the focus has landed: on the list, it stays.
      options.afterNow(() => {
        const open = shown;
        if (open === null || open.tab !== tab) return;
        if (!open.view.webContents.isDestroyed() && open.view.webContents.isFocused()) return;
        hide();
      });
    },
  };
};
