// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useSyncExternalStore } from "react";
import type { Desktop } from "./desktop";

// The desktop app draws its window's controls over the page's top row, on no
// fill of their own (docs/architecture/clients.md). The page tells it how tall
// that row is, so they fill it, and the theme's text color, for their
// symbols: as the window opens, and whenever either changes. Their room at the
// row's sides is kept free in CSS (`--controls-*`, `window-px-*`).

/** What lies under the window's controls in place of the window's own top row. */
interface Lying {
  /** Its height in CSS pixels; the window's own row's when absent. */
  readonly row?: number;
  /** The CSS color of its text, which their symbols take; the page's text's when absent. */
  readonly text?: string;
}

/** What lies under the controls now, the latest last. */
let under: ReadonlyArray<Lying> = [];
const listeners = new Set<() => void>();

const changed = () => {
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const current = () => under;

/**
 * While the calling component shows, it lies under the window's controls
 * rather than the window's own top row: a row `row` CSS pixels tall, such as
 * the browser's tab strip beside the conversation, or text in `text`, such
 * as the image viewer's white on its black.
 */
export function useUnderControls(row: number | undefined, text?: string): void {
  useEffect(() => {
    const lying: Lying = {
      ...(row === undefined ? {} : { row }),
      ...(text === undefined ? {} : { text }),
    };
    under = [...under, lying];
    changed();
    return () => {
      under = under.filter((each) => each !== lying);
      changed();
    };
  }, [row, text]);
}

/** `useUnderControls`, for what shows only inside another component, as a dialog's popup does. */
export function UnderControls({ row, text }: { readonly row?: number; readonly text?: string }) {
  useUnderControls(row, text);
  return null;
}

/** `css`, a CSS color, as `#rrggbb` as the page draws it now: the browser resolves and converts it. */
function hexOf(css: string): string | null {
  const probe = document.createElement("span");
  probe.style.color = css;
  document.body.append(probe);
  const drawn = getComputedStyle(probe).color;
  probe.remove();
  const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (context === null) return null;
  context.fillStyle = drawn;
  context.fillRect(0, 0, 1, 1);
  const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;
  if (red === undefined || green === undefined || blue === undefined) return null;
  return `#${[red, green, blue].map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

/**
 * Calls `redrawn` each time the page may draw its colors or its size anew:
 * the appearance and the theme, which change its root's classes and the
 * theme's sheets in its head, and the zoom, which changes how many of the
 * screen's pixels a CSS pixel takes. Answers a function that stops it.
 */
function watchDrawing(redrawn: () => void): () => void {
  const drawn = new MutationObserver(redrawn);
  drawn.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class", "data-theme"],
  });
  // A theme's own sheet is held back, while Settings shows it, through its `media`.
  drawn.observe(document.head, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ["media"],
  });
  const atZoom = () => window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
  let zoom = atZoom();
  const zoomed = () => {
    zoom.removeEventListener("change", zoomed);
    zoom = atZoom();
    zoom.addEventListener("change", zoomed);
    redrawn();
  };
  zoom.addEventListener("change", zoomed);
  return () => {
    drawn.disconnect();
    zoom.removeEventListener("change", zoomed);
  };
}

/**
 * Tells `app`, the desktop app, the row under its window's controls, `own` CSS
 * pixels tall, and the color of the page's text, unless something of
 * `useUnderControls` lies there; again as either changes, and as the theme,
 * the appearance or the zoom changes.
 */
export function useReportWindowControls(app: Desktop | null, own: number): void {
  const lying = useSyncExternalStore(subscribe, current);
  useEffect(() => {
    if (app === null) return;
    const row = lying.findLast((each) => each.row !== undefined)?.row ?? own;
    const text = lying.findLast((each) => each.text !== undefined)?.text ?? "var(--foreground)";
    // The drag band below the controls follows the row, which macOS's overlay does not.
    const root = document.documentElement.style;
    root.setProperty("--controls-row", `${row}px`);
    let told: string | null = null;
    const report = () => {
      const symbols = hexOf(text);
      // The head changes for more than the theme, the window's title among them: only a change is told.
      const zoom = window.devicePixelRatio;
      const now = `${symbols}@${zoom}`;
      if (symbols === null || now === told) return;
      told = now;
      app.reportWindowControls({ row, symbols });
    };
    report();
    const stop = watchDrawing(report);
    return () => {
      stop();
      root.removeProperty("--controls-row");
    };
  }, [app, lying, own]);
}
