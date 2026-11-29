// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useSyncExternalStore } from "react";
import { type Channels, over, readableOn } from "./controlsColor";
import type { Desktop } from "./desktop";

// The desktop app draws its window's controls over the page's top row, on no
// fill of their own (docs/architecture/clients.md). The page tells it how tall
// that row is, so they fill it, and the color of the text of whatever surface
// lies under them, for their symbols: as the window opens, and whenever
// either changes. Their room at the row's sides is kept free in CSS
// (`--controls-*`, `window-px-*`).

/** The rows that lie under the controls in place of the window's own top row, the latest last. */
let rows: ReadonlyArray<{ readonly row: number }> = [];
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
const current = () => rows;

/**
 * While the calling component shows, a row `row` CSS pixels tall lies under
 * the window's controls rather than the window's own top row, such as the
 * browser's tab strip beside the conversation.
 */
export function useUnderControls(row: number): void {
  useEffect(() => {
    const lying = { row };
    rows = [...rows, lying];
    changed();
    return () => {
      rows = rows.filter((each) => each !== lying);
      changed();
    };
  }, [row]);
}

/** One pixel the page's colors are drawn to, to read them back as the page draws them now. */
let pixel: CanvasRenderingContext2D | null | undefined;

/** `css`, a CSS color, as the page draws it now: the browser resolves and converts it. */
function channelsOf(css: string): Channels | null {
  if (pixel === undefined) {
    pixel = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  }
  if (pixel === null) return null;
  pixel.clearRect(0, 0, 1, 1);
  // A color the canvas cannot read leaves its fill as it was: nothing, then.
  pixel.fillStyle = "transparent";
  pixel.fillStyle = css;
  pixel.fillRect(0, 0, 1, 1);
  const [red, green, blue, alpha] = pixel.getImageData(0, 0, 1, 1).data;
  if (red === undefined || green === undefined || blue === undefined || alpha === undefined) {
    return null;
  }
  return [red, green, blue, alpha];
}

/** `css`, a CSS color, as `#rrggbb` as the page draws it now. */
function hexOf(css: string): string | null {
  const channels = channelsOf(css);
  if (channels === null) return null;
  return `#${channels
    .slice(0, 3)
    .map((channel) => channel.toString(16).padStart(2, "0"))
    .join("")}`;
}

/**
 * A box the page keeps out of sight over the part of its top row the
 * controls leave it (`env(titlebar-area-*)`): the controls lie beside it.
 */
function titleBarArea(): HTMLElement {
  const probe = document.createElement("div");
  probe.setAttribute("aria-hidden", "true");
  probe.style.cssText =
    "position:fixed;top:0;visibility:hidden;pointer-events:none;left:env(titlebar-area-x,0px);width:env(titlebar-area-width,100vw);height:env(titlebar-area-height,0px)";
  document.body.append(probe);
  return probe;
}

/**
 * The color of the text of what the page draws under the window's controls,
 * a `row` CSS pixels tall top row, at the controls' corner:
 * whatever lies there, a row, a screen that reaches up under them, a dialog's
 * scrim or the image viewer. What shows there is the first surface with a
 * background nothing shows through, under the scrims and tints over it; its
 * text is the text of what lies on top, such as the viewer's over its
 * backdrop, or else the surface's own, such as a dark stage's under a scrim
 * that inherits the page's dark text. `null` where the window has no
 * controls over its page, as in full screen.
 */
function textUnderControls(area: HTMLElement, row: number): string | null {
  const free = area.getBoundingClientRect();
  if (free.height === 0) return null;
  const width = document.documentElement.clientWidth;
  // The controls take the row's start (macOS, or a right-to-left Windows) or its end.
  const x = free.left > 0 ? free.left / 2 : (free.right + width) / 2;
  const y = Math.min(free.height, row) / 2;
  const stack = document.elementsFromPoint(x, y).map((element) => {
    const style = getComputedStyle(element);
    return { background: channelsOf(style.backgroundColor), text: style.color };
  });
  const top = stack[0]?.text ?? getComputedStyle(document.body).color;
  // Topmost first: the scrims and tints down to the first surface nothing shows through.
  const tints: Array<Channels> = [];
  for (const { background, text } of stack) {
    if (background === null || background[3] === 0) continue;
    if (background[3] < 255) {
      tints.push(background);
      continue;
    }
    const texts = [top, text];
    const index = readableOn(
      texts.map(channelsOf),
      tints.reduceRight((below, tint) => over(tint, below), background),
    );
    return texts[index] ?? top;
  }
  return top;
}

/**
 * Calls `redrawn` each time the page may draw what lies under the controls
 * anew: the appearance and the theme, which change its root's classes and the
 * theme's sheets in its head; what the page shows, a screen, a dialog or a
 * viewer coming or going, and once it has slid or faded in; the window's size; and the zoom, which changes how
 * many of the screen's pixels a CSS pixel takes. Once a frame at most.
 * Answers a function that stops it.
 */
function watchDrawing(redrawn: () => void): () => void {
  let frame: number | null = null;
  const soon = () => {
    if (frame !== null) return;
    frame = requestAnimationFrame(() => {
      frame = null;
      redrawn();
    });
  };
  const drawn = new MutationObserver(soon);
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
  drawn.observe(document.body, { childList: true, subtree: true });
  // A sheet or a pane slides in, or fades, after it is added or switched: read it once it is there.
  document.addEventListener("transitionend", soon, true);
  document.addEventListener("animationend", soon, true);
  window.addEventListener("resize", soon);
  const atZoom = () => window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
  let zoom = atZoom();
  const zoomed = () => {
    zoom.removeEventListener("change", zoomed);
    zoom = atZoom();
    zoom.addEventListener("change", zoomed);
    soon();
  };
  zoom.addEventListener("change", zoomed);
  return () => {
    drawn.disconnect();
    document.removeEventListener("transitionend", soon, true);
    document.removeEventListener("animationend", soon, true);
    window.removeEventListener("resize", soon);
    zoom.removeEventListener("change", zoomed);
    if (frame !== null) cancelAnimationFrame(frame);
  };
}

/**
 * Tells `app`, the desktop app, the row under its window's controls, `own` CSS
 * pixels tall unless a row of `useUnderControls` lies there, and the color of
 * the text of what lies under them; again as either changes.
 */
export function useReportWindowControls(app: Desktop | null, own: number): void {
  const lying = useSyncExternalStore(subscribe, current);
  useEffect(() => {
    if (app === null) return;
    const row = lying.at(-1)?.row ?? own;
    // The drag band below the controls follows the row, which macOS's overlay does not.
    const root = document.documentElement.style;
    root.setProperty("--controls-row", `${row}px`);
    const area = titleBarArea();
    let read: string | null = null;
    let told: string | null = null;
    const report = () => {
      // Out of full screen, or with nothing drawn under the controls, the page's own text.
      const text = textUnderControls(area, row) ?? getComputedStyle(document.body).color;
      const zoom = window.devicePixelRatio;
      // Only a change is converted and told: the page changes often, what lies under the controls seldom.
      if (`${text}@${zoom}` === read) return;
      read = `${text}@${zoom}`;
      const symbols = hexOf(text);
      const now = `${symbols}@${zoom}`;
      if (symbols === null || now === told) return;
      told = now;
      app.reportWindowControls({ row, symbols });
    };
    report();
    const stop = watchDrawing(report);
    return () => {
      stop();
      area.remove();
      root.removeProperty("--controls-row");
    };
  }, [app, lying, own]);
}
