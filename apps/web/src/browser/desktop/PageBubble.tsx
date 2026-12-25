// SPDX-License-Identifier: AGPL-3.0-or-later
import { type BrowserBubble, bubbleFrameName } from "@j3-bots/desktop-bridge";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { cn } from "../../lib/cn";
import type { DesktopBrowserBridge } from "../../live/desktop";

// A bubble over the tab, as Chrome's find box, zoom and permission bubbles
// and its line about leaving full screen are: drawn by this page, with its
// state, words and look, in a window of its own document that the app lays
// over the tab as a view of its own (`bubbles.ts` in the desktop app), so the
// page under it stays live and takes the clicks around it. While something of
// this page lies over the tab, which then shows as a still, the bubble is
// drawn here instead, under that menu or list, in the same place; so it is
// in a page with no views, as the gallery's.

/** Room around a bubble for its shadow, in its window. */
const SHADOW = 12;
/** The least room between a bubble and the window's edges. */
const EDGE = 8;

/** Where a bubble goes, in this page's CSS pixels: the page measures its anchors as it lays out. */
export type BubblePlace =
  /** Under `anchor`, its start, center or end at the anchor's. */
  | {
      readonly at: "under";
      readonly anchor: HTMLElement | null;
      readonly align: "start" | "center" | "end";
    }
  /** In a top corner of `area`, the page's, as Chrome's find box is in its end one. */
  | {
      readonly at: "corner";
      readonly area: HTMLElement | null;
      readonly align: "start" | "end";
    }
  /** At the top of the window, in its middle, as the line about leaving full screen is. */
  | { readonly at: "top" };

/**
 * Tells the browser of a bubble's own window as it comes and goes: the keys
 * pressed there are the browser's shortcuts, as in this page.
 */
export const BubbleWindows = createContext<(window: Window, here: boolean) => void>(() => {});

/** A bubble's own window, and the element in it the bubble is drawn in. */
interface BubbleWindow {
  readonly window: Window;
  readonly root: HTMLElement;
}

/** The bubbles' windows this page opened, by name: each opened once, and drawn in again. */
const opened = new Map<BrowserBubble, BubbleWindow>();
/** Who hears of a bubble's window opening. */
const openings = new Set<() => void>();
const onOpening = (listener: () => void) => {
  openings.add(listener);
  return () => {
    openings.delete(listener);
  };
};
/** `bubble`'s window, while this page has it open. */
const openedWindow = (bubble: BrowserBubble): BubbleWindow | null => {
  const known = opened.get(bubble);
  return known !== undefined && !known.window.closed ? known : null;
};

/** This page's styles, as a bubble's window takes them: its stylesheets and style elements, in order. */
const stylesOf = (head: HTMLHeadElement): ReadonlyArray<Element> => [
  ...head.querySelectorAll('style, link[rel="stylesheet"]'),
];

/**
 * Copies this page's styles, and its root's theme and language, into
 * `into`, and keeps them so as they change: each style is copied once and
 * then changed in place, so the bubble never shows without its look.
 */
function mirrorStyles(into: Document): () => void {
  const copies = new Map<Element, Element>();
  const sync = () => {
    const sources = stylesOf(document.head);
    for (const [source, copy] of copies) {
      if (sources.includes(source)) continue;
      copy.remove();
      copies.delete(source);
    }
    // Each new one after the copy of the one before it, in the order the page has them, which
    // their rules depend on; one copied already stays where it is, since a stylesheet moved
    // loads again.
    let after: Element | null = null;
    for (const source of sources) {
      let copy = copies.get(source);
      if (copy === undefined) {
        copy = into.importNode(source, true);
        copies.set(source, copy);
        if (after === null) into.head.prepend(copy);
        else after.after(copy);
      } else {
        for (const name of copy.getAttributeNames()) {
          if (!source.hasAttribute(name)) copy.removeAttribute(name);
        }
        for (const name of source.getAttributeNames()) {
          const value = source.getAttribute(name) ?? "";
          if (copy.getAttribute(name) !== value) copy.setAttribute(name, value);
        }
        if (source.tagName === "STYLE" && copy.textContent !== source.textContent) {
          copy.textContent = source.textContent;
        }
      }
      after = copy;
    }
  };
  const syncRoot = () => {
    const from = document.documentElement;
    const to = into.documentElement;
    for (const name of to.getAttributeNames()) {
      if (!from.hasAttribute(name)) to.removeAttribute(name);
    }
    for (const name of from.getAttributeNames()) {
      to.setAttribute(name, from.getAttribute(name) ?? "");
    }
    // The bubble's window shows nothing of its own: only the bubble.
    to.style.setProperty("background", "transparent", "important");
  };
  sync();
  syncRoot();
  const head = new MutationObserver(sync);
  head.observe(document.head, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
  });
  const root = new MutationObserver(syncRoot);
  root.observe(document.documentElement, { attributes: true });
  return () => {
    head.disconnect();
    root.disconnect();
  };
}

/** Opens `bubble`'s window, which the app lays over the tab as a view, unless it is open. */
function openBubbleWindow(bubble: BrowserBubble) {
  if (openedWindow(bubble) !== null) return;
  const made = window.open("", bubbleFrameName(bubble));
  // The app opens none where it has no views for bubbles, as in a plain browser.
  if (made === null) return;
  const into = made.document;
  into.title = bubble;
  const body = into.body;
  body.style.setProperty("margin", "0");
  body.style.setProperty("overflow", "hidden");
  body.style.setProperty("background", "transparent", "important");
  const root = into.createElement("div");
  body.replaceChildren(root);
  const stop = mirrorStyles(into);
  made.addEventListener("pagehide", stop, { once: true });
  opened.set(bubble, { window: made, root });
  for (const listener of openings) listener();
}

/** `bubble`'s window, opened once it is `wanted` and kept after. */
function useBubbleWindow(bubble: BrowserBubble, wanted: boolean) {
  useEffect(() => {
    if (wanted) openBubbleWindow(bubble);
  }, [bubble, wanted]);
  return useSyncExternalStore(onOpening, () => openedWindow(bubble));
}

/** The style sheets of bubbles' windows that failed to load: the first frame waits for them no more. */
const failedSheets = new WeakSet<Element>();

/** Whether every style sheet of `into` has loaded, or failed to. */
function sheetsLoaded(into: Document) {
  // Its elements are its window's own, of that window's classes, not this page's.
  const Link = into.defaultView?.HTMLLinkElement;
  if (Link === undefined) return true;
  for (const link of into.querySelectorAll('link[rel="stylesheet"]')) {
    if (link instanceof Link && link.sheet === null && !failedSheets.has(link)) return false;
  }
  return true;
}

/** Whether `into`'s style sheets have all loaded, as the bubble's first frame needs them. */
function useStyled(into: Document | null) {
  const subscribe = useCallback(
    (changed: () => void) => {
      const view = into?.defaultView;
      if (into === null || view === null || view === undefined) return () => {};
      // A sheet's load and error do not bubble, but pass through its document as they are
      // captured.
      const failed = (event: Event) => {
        if (event.target instanceof view.Element) failedSheets.add(event.target);
        changed();
      };
      into.addEventListener("load", changed, true);
      into.addEventListener("error", failed, true);
      return () => {
        into.removeEventListener("load", changed, true);
        into.removeEventListener("error", failed, true);
      };
    },
    [into],
  );
  return useSyncExternalStore(subscribe, () => into !== null && sheetsLoaded(into));
}

/**
 * Calls `then` once `ms` have passed since it was drawn, unless it goes
 * first: as a bubble that closes by itself, whose new key starts it again.
 */
export function After({ ms, then }: { readonly ms: number; readonly then: () => void }) {
  const done = useEffectEvent(then);
  useEffect(() => {
    const timer = setTimeout(() => done(), ms);
    return () => clearTimeout(timer);
  }, [ms]);
  return null;
}

/** How long the page asks for motion: none where the person asked for less. */
const fadeMs = () => (window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 150);

/** Where a bubble of `size` goes for `place`, in this page's CSS pixels, its shadow's room included. */
function boundsOf(place: BubblePlace, size: { readonly width: number; readonly height: number }) {
  const viewport = document.documentElement.clientWidth;
  let x: number;
  let y: number;
  if (place.at === "under") {
    if (place.anchor === null) return null;
    const anchor = place.anchor.getBoundingClientRect();
    y = anchor.bottom + 6;
    x =
      place.align === "start"
        ? anchor.left
        : place.align === "end"
          ? anchor.right - size.width
          : anchor.left + anchor.width / 2 - size.width / 2;
  } else if (place.at === "corner") {
    if (place.area === null) return null;
    const area = place.area.getBoundingClientRect();
    y = area.top + EDGE;
    const toRight = (place.align === "end") !== (document.dir === "rtl");
    x = toRight ? area.right - EDGE - size.width : area.left + EDGE;
  } else {
    y = 16;
    x = (viewport - size.width) / 2;
  }
  x = Math.max(EDGE, Math.min(x, viewport - EDGE - size.width));
  return {
    x: Math.round(x - SHADOW),
    y: Math.round(y - SHADOW),
    width: Math.ceil(size.width + SHADOW * 2),
    height: Math.ceil(size.height + SHADOW * 2),
  };
}

/**
 * A bubble over the tab while `open`: it fades in where `place` says and
 * out as it closes. `focus`: each new value has it take the keys, as the
 * find box does as it opens or is asked for again. `inPage`: something of
 * this page lies over the tab, so the bubble is drawn here, under it.
 * `onLeave`: the keys it had went elsewhere while it was open, as with a
 * click on the page.
 */
export function PageBubble({
  bridge,
  bubble,
  open,
  place,
  focus = null,
  inPage,
  label,
  role = "dialog",
  onLeave,
  onEscape,
  onPointer,
  className,
  children,
}: {
  readonly bridge: DesktopBrowserBridge;
  readonly bubble: BrowserBubble;
  readonly open: boolean;
  readonly place: BubblePlace;
  readonly focus?: number | null;
  readonly inPage: boolean;
  readonly label: string;
  readonly role?: "dialog" | "search" | "status";
  readonly onLeave?: () => void;
  /** `Esc` pressed in it, which closes it. */
  readonly onEscape?: () => void;
  /** The pointer came over the bubble, or left it. */
  readonly onPointer?: (over: boolean) => void;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const report = useContext(BubbleWindows);
  // Shown while open, and while it fades out after.
  const [shown, setShown] = useState(open);
  // Faded in once it is in place; it fades out as it closes.
  const [visible, setVisible] = useState(false);
  if (open && !shown) setShown(true);
  useEffect(() => {
    if (open || !shown) return;
    const timer = setTimeout(() => {
      setShown(false);
      setVisible(false);
    }, fadeMs());
    return () => clearTimeout(timer);
  }, [open, shown]);

  const views = bridge.bubbleViews;
  const drawnHere = inPage || !views;
  const own = useBubbleWindow(bubble, !drawnHere && shown);
  const styled = useStyled(drawnHere || own === null ? null : own.window.document);

  // The keys pressed in its own window are the browser's, as in this page; the keys leaving it
  // are the person's click elsewhere.
  const leave = useEffectEvent(() => {
    // Closed, it gives the keys back by itself once it has faded out.
    if (open) onLeave?.();
  });
  useEffect(() => {
    if (own === null || drawnHere) return;
    const target = own.window;
    const onBlur = () => leave();
    report(target, true);
    target.addEventListener("blur", onBlur);
    return () => {
      report(target, false);
      target.removeEventListener("blur", onBlur);
    };
  }, [own, drawnHere, report]);

  // The bubble's box, measured as it lays out; and the box drawn now, which its observer follows.
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const drawBox = useCallback((element: HTMLDivElement | null) => {
    boxRef.current = element;
    setBox(element);
  }, []);
  const [bounds, setBounds] = useState<ReturnType<typeof boundsOf>>(null);
  const measure = useEffectEvent(() => {
    const element = boxRef.current;
    if (element === null) return setBounds(null);
    const { width, height } = element.getBoundingClientRect();
    const next = boundsOf(place, { width, height });
    setBounds((was) =>
      was !== null &&
      next !== null &&
      was.x === next.x &&
      was.y === next.y &&
      was.width === next.width &&
      was.height === next.height
        ? was
        : next,
    );
  });
  // Its anchor moves as the page lays out, and its size with what it says.
  useLayoutEffect(() => measure());
  useEffect(() => {
    if (box === null) return;
    const observer = new ResizeObserver(() => measure());
    observer.observe(box);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [box]);

  // The view goes where the bubble is once it is drawn there, and takes the keys once for each
  // ask; the bubble fades in once it is there.
  const ready = shown && bounds !== null && (drawnHere || styled);
  const focusedFor = useRef<number | null>(null);
  useEffect(() => {
    if (!views) return;
    if (!ready || drawnHere) {
      bridge.placeBubble({ bubble, bounds: null, focus: false });
      focusedFor.current = null;
      return;
    }
    const takes = open && focus !== null && focusedFor.current !== focus;
    if (takes) {
      focusedFor.current = focus;
      // The keys come to the bubble itself, as `Esc`, unless something in it has them.
      const element = boxRef.current;
      if (element !== null && !element.contains(element.ownerDocument.activeElement))
        element.focus({ preventScroll: true });
    }
    bridge.placeBubble({ bubble, bounds, focus: takes });
  }, [views, bridge, bubble, bounds, ready, drawnHere, focus, open]);
  useEffect(() => {
    if (!ready || !open) return;
    const frame = requestAnimationFrame(() => setVisible(true));
    return () => cancelAnimationFrame(frame);
  }, [ready, open]);
  // Gone from this page, it goes from over the tab.
  useEffect(
    () => () => {
      if (views) bridge.placeBubble({ bubble, bounds: null, focus: false });
    },
    [views, bridge, bubble],
  );

  if (!shown || (!drawnHere && own === null)) return null;
  const content = (
    <div
      ref={drawBox}
      role={role}
      tabIndex={-1}
      aria-label={label}
      aria-live={role === "status" ? "polite" : undefined}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || onEscape === undefined) return;
        event.preventDefault();
        onEscape();
      }}
      onPointerEnter={() => onPointer?.(true)}
      onPointerLeave={() => onPointer?.(false)}
      style={
        drawnHere && bounds !== null
          ? { left: bounds.x + SHADOW, top: bounds.y + SHADOW }
          : { left: SHADOW, top: SHADOW }
      }
      className={cn(
        "w-max rounded-lg border border-border bg-surface text-sm text-foreground shadow-overlay outline-none",
        "transition-[opacity,translate] duration-(--duration-fast) ease-out motion-reduce:transition-none",
        drawnHere ? "fixed z-40" : "absolute",
        open && visible ? "translate-y-0 opacity-100" : "-translate-y-1 opacity-0",
        className,
      )}
    >
      {children}
    </div>
  );
  return createPortal(content, drawnHere || own === null ? document.body : own.root);
}
