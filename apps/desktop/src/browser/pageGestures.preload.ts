// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics globalTimers:off -- a page's preload, outside any Effect program, which waits for a wheel's event to pass the page's listeners and for a swipe to end.
import { ipcRenderer } from "electron";
import { PAGE_GESTURES_CHANNEL } from "./pageGesturesCalls.ts";

// The person's swipe between pages, as Chrome's: two fingers moved sideways
// on a touchpad, past the edge of a page that has nowhere more to scroll
// that way, pull an arrow in from that edge of the page. Let go once the
// arrow is full, and the tab goes back (from the left edge) or forward (from
// the right); let go short of it, and the arrow slides away. Chrome's own
// thresholds: it starts past 60 pixels, and is full at 30% of the screen's
// longer side (read in Chromium's `overscroll_configuration.cc` and
// `OverscrollController`). A page that takes the wheel itself, scrolls with
// it, or turns its overscroll off (`overscroll-behavior-x`) keeps it, as in
// Chrome. A page cannot tell a touchpad's swipe from a mouse's tilted wheel
// by anything but its steps: a wheel's are whole notches, 120 each
// (`wheelDeltaX`), and only a swipe with finer steps takes the tab anywhere.
// On a Mac, the mouse's back and forward buttons reach only the page too.
// Runs sandboxed, in the main frame of every tab, shared and private.

const mac = process.platform === "darwin";

/** How far past the page's edge a swipe goes before the arrow shows, in CSS pixels. */
const START = 60;
/** The share of the screen's longer side a swipe goes past the edge for the arrow to be full. */
const COMPLETE_SHARE = 0.3;
/** A swipe has ended once no wheel's event came for this long: a page hears no finger lift. */
const ENDED_AFTER_MS = 150;
/** How long the arrow takes to go, when the person's motion is not reduced. */
const LEAVE_MS = 120;
/** The arrow's circle, and how far into the page it comes when full, in CSS pixels. */
const SIZE = 40;
const INSET = 16;

type Way = "back" | "forward";
interface Ways {
  readonly back: boolean;
  readonly forward: boolean;
}

const isWays = (value: unknown): value is Ways =>
  typeof value === "object" &&
  value !== null &&
  typeof Reflect.get(value, "back") === "boolean" &&
  typeof Reflect.get(value, "forward") === "boolean";

/** One swipe, from its first wheel's event until none came for a while. */
interface Swipe {
  /** Which ways the tab can go, once the main process answered; asked as the swipe goes sideways. */
  ways: Ways | null;
  asked: boolean;
  /** How far past the edge it went: below 0 toward going back, above it toward forward. */
  past: number;
  /** A step finer than a wheel's notch came: a touchpad's, not a mouse's. */
  fine: boolean;
  /** The page scrolled with it, or took it: it is the page's to the end. */
  page: boolean;
  /** The arrow it shows, once it went far enough. */
  arrow: Arrow | null;
  ended: ReturnType<typeof setTimeout> | null;
}

/** The arrow at the edge of the page, drawn apart from the page's own styles. */
interface Arrow {
  readonly host: HTMLElement;
  readonly circle: HTMLElement;
  readonly way: Way;
}

const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The colors of the arrow, as the page's light or dark scheme has them. */
const colors = () =>
  window.matchMedia("(prefers-color-scheme: dark)").matches
    ? { surface: "#2b2b2b", line: "rgba(255, 255, 255, 0.14)", ink: "#e8e8e8" }
    : { surface: "#ffffff", line: "rgba(0, 0, 0, 0.12)", ink: "#1f1f1f" };

const SVG = "http://www.w3.org/2000/svg";

/** A new arrow at the edge `way` goes from. Styled through the CSSOM, which no page's policy refuses. */
const drawArrow = (way: Way): Arrow => {
  const host = document.createElement("div");
  host.style.setProperty("all", "initial");
  host.style.setProperty("position", "fixed");
  host.style.setProperty("inset", "0");
  host.style.setProperty("pointer-events", "none");
  host.style.setProperty("z-index", "2147483647");
  const shadow = host.attachShadow({ mode: "closed" });
  const circle = document.createElement("div");
  const { surface, line, ink } = colors();
  for (const [name, value] of [
    ["position", "absolute"],
    ["top", `calc(50% - ${SIZE / 2}px)`],
    [way === "back" ? "left" : "right", `${-SIZE}px`],
    ["width", `${SIZE}px`],
    ["height", `${SIZE}px`],
    ["box-sizing", "border-box"],
    ["display", "flex"],
    ["align-items", "center"],
    ["justify-content", "center"],
    ["border-radius", "50%"],
    ["border", `1px solid ${line}`],
    ["background", surface],
    ["color", ink],
    ["--surface", surface],
    ["--ink", ink],
  ] as const) {
    circle.style.setProperty(name, value);
  }
  const icon = document.createElementNS(SVG, "svg");
  for (const [name, value] of [
    ["width", "20"],
    ["height", "20"],
    ["viewBox", "0 0 24 24"],
    ["fill", "none"],
    ["stroke", "currentColor"],
    ["stroke-width", "2"],
    ["stroke-linecap", "round"],
    ["stroke-linejoin", "round"],
  ] as const) {
    icon.setAttribute(name, value);
  }
  const path = document.createElementNS(SVG, "path");
  path.setAttribute("d", way === "back" ? "M19 12H5M12 5l-7 7 7 7" : "M5 12h14M12 5l7 7-7 7");
  icon.append(path);
  circle.append(icon);
  shadow.append(circle);
  document.documentElement.append(host);
  return { host, circle, way };
};

/** Moves the arrow in as far as `progress` (0 to 1) of the way; full, it fills in. */
const drawProgress = (arrow: Arrow, progress: number) => {
  const shift = progress * (SIZE + INSET);
  arrow.circle.style.setProperty(
    "transform",
    `translateX(${arrow.way === "back" ? shift : -shift}px)`,
  );
  const full = progress >= 1;
  arrow.circle.style.setProperty("background", full ? "var(--ink)" : "var(--surface)");
  arrow.circle.style.setProperty("color", full ? "var(--surface)" : "var(--ink)");
};

/** Takes the arrow away: it fades where it is once the tab goes, or slides back out. */
const removeArrow = (arrow: Arrow, went: boolean) => {
  if (reduced()) {
    arrow.host.remove();
    return;
  }
  const { style } = arrow.circle;
  style.setProperty(
    "transition",
    `opacity ${LEAVE_MS}ms ease-out, transform ${LEAVE_MS}ms ease-out`,
  );
  style.setProperty("opacity", "0");
  if (!went) style.setProperty("transform", "translateX(0)");
  setTimeout(() => arrow.host.remove(), LEAVE_MS);
};

/** Whether `element` can scroll further the way `dx` goes. */
const scrollsWay = (element: Element, dx: number, root: boolean): boolean => {
  const range = element.scrollWidth - element.clientWidth;
  if (range < 1) return false;
  const style = getComputedStyle(element);
  const overflow = style.overflowX;
  if (
    root
      ? overflow === "hidden" || overflow === "clip"
      : overflow !== "auto" && overflow !== "scroll"
  )
    return false;
  // Right to left, the start is at the right and the scroll offset runs negative from 0.
  const from = Math.abs(element.scrollLeft);
  const towardStart = style.direction === "rtl" ? dx > 0 : dx < 0;
  return towardStart ? from > 0.5 : from < range - 0.5;
};

/** Whether anything under the wheel can scroll further the way `dx` goes, the page itself last. */
const pageScrolls = (event: WheelEvent, dx: number): boolean => {
  const root = document.scrollingElement;
  for (const node of event.composedPath()) {
    if (node instanceof Element && node !== root && scrollsWay(node, dx, false)) return true;
  }
  return root !== null && scrollsWay(root, dx, true);
};

/** Whether the page turned its overscroll off, which in Chrome keeps a swipe from going anywhere. */
const overscrollOff = () =>
  [document.documentElement, document.body].some(
    (element) => element !== null && getComputedStyle(element).overscrollBehaviorX !== "auto",
  );

/** Whether a step is finer than a mouse wheel's notch: Chromium names a notch 120. */
const fineStep = (event: WheelEvent) => {
  const notches: unknown = Reflect.get(event, "wheelDeltaX");
  return typeof notches === "number" && notches % 120 !== 0;
};

if (process.isMainFrame) {
  let swipe: Swipe | null = null;

  const end = () => {
    const ended = swipe;
    swipe = null;
    if (ended === null) return;
    if (ended.ended !== null) clearTimeout(ended.ended);
    const way: Way = ended.past < 0 ? "back" : "forward";
    const went =
      !ended.page &&
      ended.fine &&
      ended.ways?.[way] === true &&
      Math.abs(ended.past) >= COMPLETE_SHARE * Math.max(screen.width, screen.height);
    if (ended.arrow !== null) removeArrow(ended.arrow, went);
    if (went) void ipcRenderer.invoke(PAGE_GESTURES_CHANNEL, { _tag: "go", way });
  };

  /** The step `event` took, once the page's listeners had it. */
  const stepped = (now: Swipe, event: WheelEvent) => {
    if (swipe !== now || now.page) return;
    // A step mostly up or down before the swipe went past the edge makes it a scroll.
    if (now.past === 0 && Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
    if (event.defaultPrevented || overscrollOff() || pageScrolls(event, event.deltaX)) {
      now.page = true;
      if (now.arrow !== null) removeArrow(now.arrow, false);
      now.arrow = null;
      return;
    }
    if (fineStep(event)) now.fine = true;
    if (!now.asked) {
      now.asked = true;
      void ipcRenderer.invoke(PAGE_GESTURES_CHANNEL, { _tag: "ask" }).then((ways: unknown) => {
        if (isWays(ways)) now.ways = ways;
      });
    }
    now.past += event.deltaX;
    const way: Way = now.past < 0 ? "back" : "forward";
    const shown = Math.abs(now.past) - START;
    if (now.arrow !== null && (now.arrow.way !== way || shown <= 0)) {
      removeArrow(now.arrow, false);
      now.arrow = null;
    }
    if (!now.fine || now.ways?.[way] !== true || shown <= 0) return;
    const complete = COMPLETE_SHARE * Math.max(screen.width, screen.height) - START;
    now.arrow ??= drawArrow(way);
    drawProgress(now.arrow, Math.min(1, shown / complete));
  };

  window.addEventListener(
    "wheel",
    (event) => {
      if (!event.isTrusted) return;
      // Ctrl is a pinch or a zoom, Shift a sideways scroll of the page, and lines or pages a mouse's.
      if (event.ctrlKey || event.shiftKey || event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL) {
        if (swipe !== null) swipe.page = true;
        return;
      }
      swipe ??= {
        ways: null,
        asked: false,
        past: 0,
        fine: false,
        page: false,
        arrow: null,
        ended: null,
      };
      const now = swipe;
      if (now.ended !== null) clearTimeout(now.ended);
      now.ended = setTimeout(end, ENDED_AFTER_MS);
      // Once every listener of the page has had it, so one that takes it keeps it.
      setTimeout(() => stepped(now, event));
    },
    { passive: true },
  );
  // A document put away or left takes no swipe with it.
  window.addEventListener("pagehide", () => {
    const left = swipe;
    swipe = null;
    if (left === null) return;
    if (left.ended !== null) clearTimeout(left.ended);
    left.arrow?.host.remove();
  });

  // A Mac's mouse: its back and forward buttons go back and forward, unless the page takes them.
  if (mac) {
    window.addEventListener("mouseup", (event) => {
      if (!event.isTrusted || (event.button !== 3 && event.button !== 4)) return;
      const way: Way = event.button === 3 ? "back" : "forward";
      setTimeout(() => {
        if (!event.defaultPrevented) {
          void ipcRenderer.invoke(PAGE_GESTURES_CHANNEL, { _tag: "go", way });
        }
      });
    });
  }
}
