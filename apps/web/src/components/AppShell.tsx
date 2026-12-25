// SPDX-License-Identifier: AGPL-3.0-or-later
import { Dialog } from "@base-ui/react/dialog";
import {
  type CSSProperties,
  type ReactNode,
  type Ref,
  type RefObject,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { cn } from "../lib/cn";
import { useKeptWhileLeaving } from "../lib/useKeptWhileLeaving";
import type { ShellLayout } from "../shell/layout";

export type Region = "roster" | "conversation" | "details";

interface AppShellProps {
  readonly roster: ReactNode;
  /** The roster folded to its faces (`RosterRail`), shown in its place; null while it shows whole. */
  readonly rail: ReactNode | null;
  /**
   * The whole roster shows over the conversation from the rail, as its search
   * opened it, until the person chooses, presses Escape or goes elsewhere.
   */
  readonly peeking: boolean;
  /** The roster over the conversation goes; `returnFocus` when Escape sent it. */
  readonly onPeekEnd: (returnFocus: boolean) => void;
  /** Under the roster or its rail, the same as it folds and unfolds: Settings. */
  readonly rosterFooter: ReactNode;
  readonly conversation: ReactNode;
  /** Null when the details are closed. */
  readonly details: ReactNode | null;
  /** What `details` holds: the details, or a bot's browser, which covers the whole shell. */
  readonly asideKind: "details" | "browser";
  /** The id of the details' heading, which names the pane. */
  readonly detailsHeadingId: string;
  /** Where focus goes when the details open as a dialog. */
  readonly detailsHeadingRef: RefObject<HTMLHeadingElement | null>;
  /** Where focus returns when that dialog closes: the conversation's title. */
  readonly returnFocusRef: RefObject<HTMLElement | null>;
  /** The region a phone shows; wider layouts show several at once. */
  readonly active: Region;
  /** As measured on `containerRef`; null before the first measure. */
  readonly layout: ShellLayout | null;
  readonly containerRef: Ref<HTMLDivElement>;
  /** The conversation's region, for what lies over it. */
  readonly conversationRef: Ref<HTMLElement>;
  readonly onCloseDetails: () => void;
}

/**
 * The three regions. The layout follows the shell's own width, not the
 * window's: one region at a time below `tablet`; roster and conversation side
 * by side from `tablet`, with the details over the conversation as a modal
 * dialog; all three side by side from `wide`, where the details are an
 * ordinary region. Each region keeps clear of the screen's safe-area insets
 * on the edges it touches. The details slide in from the end on `slide`, beside
 * the conversation or over it, and slide back out on the quicker `out` ease,
 * keeping what they showed until they are gone. A bot's browser is a modal
 * dialog over the whole shell at every width: it rises from the bottom on a
 * phone and fades in from the tablet up.
 *
 * From `tablet` the roster can fold to a rail of faces. As with the details,
 * its room changes at once, so the conversation is laid out once, and the
 * roster's own box grows or shrinks over that room on `slide`, never moving
 * what it shows, which keeps its own width. From the rail the whole roster can
 * show over the conversation, in the same box, without taking room from it.
 */
export function AppShell({
  roster,
  rail,
  peeking,
  onPeekEnd,
  rosterFooter,
  conversation,
  details,
  asideKind,
  detailsHeadingId,
  detailsHeadingRef,
  returnFocusRef,
  active,
  layout,
  containerRef,
  conversationRef,
  onCloseDetails,
}: AppShellProps) {
  // The dialog is drawn inside the shell, so it lies over the shell and not over the page around it.
  const [frame, setFrame] = useState<HTMLDivElement | null>(null);
  const pane = useKeptWhileLeaving(details);
  // The kind of what leaves stays with it, so it leaves as it came.
  const [keptKind, setKeptKind] = useState(asideKind);
  if (details !== null && keptKind !== asideKind) setKeptKind(asideKind);
  const browser = (details === null ? keptKind : asideKind) === "browser";
  const modal = layout === "phone" || layout === "tablet" || browser;
  const covered = details !== null && modal;
  // The details as a region beside the conversation, until they have slid away.
  const beside = pane.shown !== null && layout === "wide" && !browser;
  const rosterRef = useRef<HTMLDivElement>(null);
  const folded = rail !== null;
  // The room the roster takes beside the conversation, and what of the window's controls at its
  // side reaches past it, over the conversation: none past the roster, but wider controls than
  // the rail, as a right-to-left window's on Windows are.
  const frameStyle: CSSProperties & Record<"--sidebar-width" | "--controls-past-sidebar", string> =
    {
      "--sidebar-width": folded ? "var(--layout-rail-width)" : "var(--layout-roster-width)",
      "--controls-past-sidebar": "max(0px, calc(var(--controls-start) - var(--sidebar-width)))",
    };
  const railShown = folded && !peeking;
  // The roster's box moves as it folds or unfolds in front of the person, not as the shell first
  // finds its layout. Its width moves from the second frame drawn at that layout on, so a change
  // starts from the width already drawn.
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    if (layout === null || drawn) return;
    let next = requestAnimationFrame(() => {
      next = requestAnimationFrame(() => setDrawn(true));
    });
    return () => cancelAnimationFrame(next);
  }, [layout, drawn]);
  // Pressing or focusing anything else in the shell puts the roster over the conversation away.
  // What it opens outside the shell, as a row's menu, is still its own.
  const peekEnd = useEffectEvent(() => onPeekEnd(false));
  useEffect(() => {
    if (!peeking || frame === null) return;
    const elsewhere = (event: Event) => {
      const target = event.target;
      if (!(target instanceof Node) || !frame.contains(target)) return;
      if (rosterRef.current?.contains(target) === true) return;
      peekEnd();
    };
    // Another window, as the desktop app's browser, coming in front leaves this page.
    const left = () => peekEnd();
    document.addEventListener("pointerdown", elsewhere, true);
    document.addEventListener("focusin", elsewhere);
    window.addEventListener("blur", left);
    return () => {
      document.removeEventListener("pointerdown", elsewhere, true);
      document.removeEventListener("focusin", elsewhere);
      window.removeEventListener("blur", left);
    };
  }, [peeking, frame]);
  return (
    <div ref={containerRef} className="@container h-full w-full">
      <div
        ref={setFrame}
        style={frameStyle}
        // Not `hidden`, which focus moving to a pane still on its way in could scroll sideways.
        className="relative flex h-full w-full overflow-clip bg-background"
      >
        <div
          ref={rosterRef}
          data-active={active === "roster" ? "" : undefined}
          inert={covered}
          // It does not touch the window's end, so what is in it keeps no room for controls there.
          className="hidden w-full shrink-0 data-active:flex @tablet:relative @tablet:flex @tablet:w-(--sidebar-width) @tablet:[--controls-end:0px]"
        >
          <aside
            onKeyDown={(event) => {
              // Escape puts the roster over the conversation away, before it closes anything else.
              if (!peeking || event.key !== "Escape" || event.defaultPrevented) return;
              event.preventDefault();
              onPeekEnd(true);
            }}
            className={cn(
              // Over the conversation while it shrinks, under the details' scrim.
              "flex w-full overflow-hidden border-border bg-sidebar @tablet:absolute @tablet:inset-y-0 @tablet:start-0 @tablet:z-10 @tablet:border-e",
              drawn &&
                "@tablet:transition-[width,box-shadow] @tablet:duration-(--duration-slide) @tablet:ease-slide motion-reduce:transition-none",
              railShown ? "@tablet:w-(--layout-rail-width)" : "@tablet:w-(--layout-roster-width)",
              peeking && "z-30 shadow-overlay",
            )}
          >
            {/* What it shows keeps its own width, so the box's growing never lays it out again. */}
            <div
              data-slot="roster"
              className={cn(
                "flex w-full shrink-0 flex-col pt-(--inset-top) pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] @max-tablet:pr-[env(safe-area-inset-right)]",
                railShown ? "@tablet:w-(--layout-rail-width)" : "@tablet:w-(--layout-roster-width)",
              )}
            >
              {railShown ? rail : roster}
              {rosterFooter}
            </div>
          </aside>
        </div>
        <main
          ref={conversationRef}
          data-slot="conversation"
          data-active={active === "conversation" ? "" : undefined}
          inert={covered}
          className={cn(
            "isolate hidden min-w-0 flex-1 flex-col pt-(--inset-top) pr-[env(safe-area-inset-right)] data-active:flex @max-tablet:pl-[env(safe-area-inset-left)] @tablet:flex @tablet:[--controls-start:var(--controls-past-sidebar)]",
            // The details beside it have the window's end, and its controls.
            beside && "[--controls-end:0px]",
          )}
        >
          {conversation}
        </main>
        {beside && (
          <aside
            aria-labelledby={detailsHeadingId}
            inert={pane.leaving}
            // A click on what in it takes no focus leaves the focus here, not on the page's body, so
            // the keys typed next are the pane's, not the conversation's (`slashIsTheComposers`).
            tabIndex={-1}
            // `clip`, as the frame.
            className="flex w-(--layout-details-width) shrink-0 overflow-clip outline-none [--controls-start:0px]"
          >
            {/*
             * The pane takes its room at once, so the conversation is laid out
             * once as it opens and once after it closes, and the details slide
             * in and out over that room with a transform, never resizing it.
             */}
            <div
              data-leaving={pane.leaving ? "" : undefined}
              onAnimationEnd={(event) => {
                if (event.target === event.currentTarget && pane.leaving) pane.gone();
              }}
              className={cn(
                "flex w-(--layout-details-width) shrink-0 animate-[pane-in_var(--duration-slide)_var(--ease-slide)] flex-col border-s border-border bg-background pt-(--inset-top) pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] [--pane-from:100%] rtl:[--pane-from:-100%] data-leaving:animate-[pane-out_var(--duration-state)_var(--ease-out)_forwards]",
              )}
            >
              {pane.shown}
            </div>
          </aside>
        )}
        <Dialog.Root
          open={details !== null && modal}
          onOpenChange={(open, change) => {
            if (open) return;
            // Escape typed into the bot's browser page is the page's.
            if (change.reason === "escape-key" && change.event.defaultPrevented) {
              change.cancel();
              return;
            }
            onCloseDetails();
          }}
          onOpenChangeComplete={(open) => {
            if (!open) pane.gone();
          }}
        >
          <Dialog.Portal container={frame}>
            {/* Beside the details, the scrim closes them; a phone's details and a bot's browser cover everything. */}
            {!browser && (
              <Dialog.Backdrop className="absolute inset-0 z-10 hidden bg-scrim transition-opacity duration-(--duration-slow) ease-out data-ending-style:opacity-0 data-starting-style:opacity-0 @tablet:block" />
            )}
            <Dialog.Popup
              aria-labelledby={detailsHeadingId}
              aria-modal
              initialFocus={detailsHeadingRef}
              finalFocus={returnFocusRef}
              className={cn(
                "absolute inset-0 z-20 flex flex-col bg-background pt-(--inset-top) pr-[env(safe-area-inset-right)] outline-none duration-(--duration-slide) ease-slide data-ending-style:duration-(--duration-state) data-ending-style:ease-out",
                browser
                  ? // A bot's browser: the whole shell, rising from the bottom on a phone and fading in from the tablet up.
                    "pl-[env(safe-area-inset-left)] transition-[translate,opacity] motion-reduce:transition-none @max-tablet:data-ending-style:translate-y-full @max-tablet:data-starting-style:translate-y-full @tablet:data-ending-style:opacity-0 @tablet:data-starting-style:opacity-0"
                  : "pb-[env(safe-area-inset-bottom)] transition-transform data-ending-style:translate-x-full data-starting-style:translate-x-full rtl:data-ending-style:-translate-x-full rtl:data-starting-style:-translate-x-full @max-tablet:pl-[env(safe-area-inset-left)] @tablet:start-auto @tablet:w-(--layout-details-width) @tablet:border-s @tablet:border-border @tablet:shadow-overlay @tablet:[--controls-start:0px]",
              )}
            >
              {pane.shown}
            </Dialog.Popup>
          </Dialog.Portal>
        </Dialog.Root>
      </div>
    </div>
  );
}
