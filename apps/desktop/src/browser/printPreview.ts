// SPDX-License-Identifier: AGPL-3.0-or-later
import { BrowserHostError } from "@j3-bots/contracts";
import type {
  BrowserPrinter,
  PrintPreviewResult,
  PrintSettings,
} from "@j3-bots/desktop-bridge/print";
import * as Effect from "effect/Effect";
import {
  type BrowserWindow,
  type Input,
  type Rectangle,
  type Session,
  session,
  type WebContents,
  WebContentsView,
} from "electron";
import {
  type PageRun,
  pageCountOf,
  pageSelectionOf,
  pagesIn,
  pdfOptionsOf,
  printOptionsOf,
} from "./print.ts";

// Chrome's print preview: the page as it will print, drawn by Chromium's own
// PDF viewer, beside the settings the browser window's page draws. The
// preview is a view of the window's own over the box the page leaves for it,
// in a session of its own that holds nothing and reaches no network: its one
// address, `https://print.preview/…`, is answered from memory with the PDF
// `printToPDF` made of the tab's page, and every other request is refused.

const PARTITION = "j3-print-preview";
const HOST = "print.preview";
/** Chromium's PDF viewer, whose frames draw the pages inside the preview's. */
const PDF_VIEWER = "chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/";

const previewSessions = new WeakSet<Session>();

/**
 * Whether `session` is the print preview's: its view keeps rules of its own,
 * which let Chromium's PDF viewer draw in it, and not the app's pages'.
 */
export const isPrintPreviewSession = (session: Session): boolean => previewSessions.has(session);

/** Whether a frame in the preview may go to `url`: the PDF viewer, or the preview's own PDF. */
const viewerFrame = (url: string) =>
  url.startsWith(PDF_VIEWER) || url.startsWith(`https://${HOST}/`) || url === "about:blank";

/** What a tab's page prints as `settings` set it: a PDF and its pages, or why there is none. */
type Printed =
  | {
      readonly _tag: "pdf";
      readonly pdf: Buffer;
      readonly runs: ReadonlyArray<PageRun> | null;
      readonly pages: number;
      readonly total: number;
    }
  | { readonly _tag: "badRange"; readonly total: number }
  | { readonly _tag: "noPages"; readonly total: number };

const failed = (cause: unknown) =>
  new BrowserHostError({ reason: "page", detail: String(cause).slice(0, 500) });

const toPdf = (contents: WebContents, options: Parameters<WebContents["printToPDF"]>[0]) =>
  Effect.tryPromise({ try: () => contents.printToPDF(options), catch: failed });

/**
 * `contents`' page as `settings` print it: made whole first, which counts its
 * pages, then again with the pages picked, so the pages are those that print.
 */
export const printedOf = (
  contents: WebContents,
  settings: PrintSettings,
): Effect.Effect<Printed, BrowserHostError> =>
  Effect.gen(function* () {
    const whole = yield* toPdf(contents, pdfOptionsOf(settings, null));
    const total = pageCountOf(whole);
    if (total === null) return yield* failed("Chromium's PDF had no page tree to count.");
    const selection = pageSelectionOf(settings.pages, total);
    switch (selection._tag) {
      case "badRange":
      case "noPages":
        return { _tag: selection._tag, total };
      case "all":
        return { _tag: "pdf", pdf: whole, runs: null, pages: total, total };
      case "some": {
        const pdf = yield* toPdf(contents, pdfOptionsOf(settings, selection.runs));
        return {
          _tag: "pdf",
          pdf,
          runs: selection.runs,
          pages: pagesIn(selection, total),
          total,
        };
      }
    }
  });

/** The preview of one browser window, while its page shows one. */
interface Shown {
  readonly view: WebContentsView;
  /** The newest preview asked for: an older one that finishes after it is not shown. */
  asked: number;
  /** The PDF the view shows, at its address's path. */
  pdf: { readonly path: string; readonly bytes: Buffer } | null;
}

export interface PrintPreview {
  /** The system's printers, as the print preview lists them. */
  readonly printers: (contents: WebContents) => Effect.Effect<ReadonlyArray<BrowserPrinter>>;
  /** Shows `contents`' page in `window`'s preview as `settings` print it. */
  readonly show: (
    window: BrowserWindow,
    contents: WebContents,
    settings: PrintSettings,
  ) => Effect.Effect<PrintPreviewResult>;
  /** Draws `window`'s preview at `bounds`, in the window's own pixels, or hides it. */
  readonly place: (window: BrowserWindow, bounds: Rectangle | null) => void;
  /** Ends `window`'s preview: its view goes, and the PDF it showed. */
  readonly close: (window: BrowserWindow) => void;
  /**
   * Prints `contents`' page to the printer `settings` name, without the
   * system's dialog; `done` hears whether it was sent, or why not.
   */
  readonly print: (
    contents: WebContents,
    settings: PrintSettings,
    done: (sent: boolean, reason: string) => void,
  ) => Effect.Effect<void, BrowserHostError>;
}

export const makePrintPreview = (options: {
  /** Escape was pressed in `window`'s preview: its page closes it. */
  readonly escape: (window: BrowserWindow) => void;
}): PrintPreview => {
  const shown = new Map<BrowserWindow, Shown>();
  let previews = 0;
  let previewSession: Session | null = null;

  /** The preview's session, set up the first time: no network, no permission, no download. */
  const sessionOf = (): Session => {
    if (previewSession !== null) return previewSession;
    const made = session.fromPartition(PARTITION);
    const refuse = () => new Response(null, { status: 404 });
    made.protocol.handle("https", (request) => {
      const url = new URL(request.url);
      if (url.host !== HOST) return refuse();
      for (const each of shown.values()) {
        if (each.pdf !== null && each.pdf.path === url.pathname) {
          return new Response(new Uint8Array(each.pdf.bytes), {
            headers: { "content-type": "application/pdf" },
          });
        }
      }
      return refuse();
    });
    made.protocol.handle("http", refuse);
    made.setPermissionRequestHandler((_contents, _permission, answer) => answer(false));
    made.setPermissionCheckHandler(() => false);
    made.on("will-download", (event) => event.preventDefault());
    previewSessions.add(made);
    previewSession = made;
    return made;
  };

  /** Whether `input` is a key the preview keeps from the viewer: its own print and save. */
  const viewersOwn = (input: Input) =>
    (input.control || input.meta) && ["p", "s", "o"].includes(input.key.toLowerCase());

  const shownIn = (window: BrowserWindow): Shown => {
    const now = shown.get(window);
    if (now !== undefined) return now;
    // Set up first: the view is made in it, under its rules.
    sessionOf();
    const view = new WebContentsView({
      webPreferences: {
        partition: PARTITION,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webviewTag: false,
        spellcheck: false,
      },
    });
    const contents = view.webContents;
    // The pages show the page's links, which go nowhere from here.
    contents.on("will-navigate", (event) => event.preventDefault());
    contents.on("will-redirect", (event) => event.preventDefault());
    contents.on("will-frame-navigate", (event) => {
      if (!event.isMainFrame && !viewerFrame(event.url)) event.preventDefault();
    });
    contents.on("will-attach-webview", (event) => event.preventDefault());
    contents.setWindowOpenHandler(() => ({ action: "deny" }));
    contents.on("before-input-event", (event, input) => {
      if (input.type !== "keyDown") return;
      if (input.key === "Escape") {
        event.preventDefault();
        options.escape(window);
      } else if (viewersOwn(input)) event.preventDefault();
    });
    const made: Shown = { view, asked: 0, pdf: null };
    shown.set(window, made);
    window.once("closed", () => close(window));
    return made;
  };

  const close = (window: BrowserWindow) => {
    const now = shown.get(window);
    if (now === undefined) return;
    shown.delete(window);
    if (!window.isDestroyed()) window.contentView.removeChildView(now.view);
    if (!now.view.webContents.isDestroyed()) now.view.webContents.close();
  };

  return {
    printers: (contents) =>
      Effect.tryPromise({ try: () => contents.getPrintersAsync(), catch: failed }).pipe(
        Effect.map((printers) =>
          printers.map((printer) => ({
            name: printer.name.slice(0, 512),
            displayName: (printer.displayName || printer.name).slice(0, 512),
          })),
        ),
        Effect.catch((error) =>
          Effect.as(Effect.logWarning("Listing the printers failed", error), []),
        ),
      ),
    show: (window, contents, settings) => {
      const preview = shownIn(window);
      const asked = ++preview.asked;
      return Effect.gen(function* () {
        const printed = yield* printedOf(contents, settings);
        if (printed._tag !== "pdf") return printed;
        const result: PrintPreviewResult = {
          _tag: "shown",
          pages: printed.pages,
          total: printed.total,
        };
        // A newer preview was asked for meanwhile, or the preview closed: this one is not shown.
        if (shown.get(window) !== preview || preview.asked !== asked) return result;
        const path = `/${(previews += 1)}.pdf`;
        preview.pdf = { path, bytes: printed.pdf };
        const viewer = preview.view.webContents;
        yield* Effect.tryPromise({
          try: () => viewer.loadURL(`https://${HOST}${path}#toolbar=0&view=Fit`),
          catch: failed,
        });
        // A printer set to black and white shows its pages in gray, as Chrome's preview does.
        if (settings.destination._tag === "printer" && !settings.color) {
          yield* Effect.tryPromise({
            try: () => viewer.insertCSS("html{filter:grayscale(1)}"),
            catch: failed,
          });
        }
        return result;
      }).pipe(
        Effect.catch((error) =>
          Effect.as(Effect.logWarning("Previewing a page's print failed", error), {
            _tag: "failed" as const,
          }),
        ),
      );
    },
    place: (window, bounds) => {
      const preview = shown.get(window);
      if (preview === undefined || window.isDestroyed()) return;
      if (bounds === null) {
        window.contentView.removeChildView(preview.view);
        return;
      }
      preview.view.setBounds(bounds);
      // Over the tab's view, which lies under the window's page while the preview is open.
      if (!window.contentView.children.includes(preview.view)) {
        window.contentView.addChildView(preview.view);
      }
    },
    close,
    print: Effect.fn("print")(function* (
      contents: WebContents,
      settings: PrintSettings,
      done: (sent: boolean, reason: string) => void,
    ) {
      // The pages picked are counted on the PDF's paper: a printer's own margins may differ.
      const printed = yield* printedOf(contents, settings);
      if (printed._tag !== "pdf") return yield* failed("No page to print.");
      const page = { title: contents.getTitle(), url: contents.getURL() };
      contents.print(printOptionsOf(settings, printed.runs, page), done);
    }),
  };
};
