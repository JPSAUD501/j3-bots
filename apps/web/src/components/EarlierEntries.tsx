// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useI18n } from "../app/context";
import { Button } from "./ui/button";

/** What comes before what a timeline draws, and what shows it. */
export interface Earlier {
  /** The key of the first row drawn: what is above it changes when this does. */
  readonly edge: string | null;
  /** Whether older entries are on their way from the server. */
  readonly loading: boolean;
  /** Draws more of what is loaded, or loads older entries once everything loaded is drawn. */
  readonly show: () => void;
}

/**
 * Above a timeline's rows while anything comes before them: Show earlier
 * messages, which the operator can press, and which shows them by itself as
 * the operator reads up to within a screen of it, in the timeline that
 * scrolls in `scroller`. The button stays the same element as more is shown,
 * so a keyboard's focus stays on it.
 *
 * What is shown comes in between the button and the rows. The browser keeps
 * in place what the operator reads, the rows, never the button (it takes no
 * part in scroll anchoring), so the button moves up, away from the view. It
 * shows more by itself again only once the operator has scrolled, unless
 * what is drawn does not reach two screens yet, or older entries just
 * arrived: a browser that kept the button in place instead would otherwise
 * show everything, page after page.
 */
export function EarlierEntries({
  scroller,
  earlier,
}: {
  readonly scroller: HTMLElement | null;
  readonly earlier: Earlier;
}) {
  const { t } = useI18n();
  // One mark per edge of what is drawn and per load, each of which shows more once at most.
  const [mark, setMark] = useState<HTMLDivElement | null>(null);
  const show = useEffectEvent(() => {
    if (!earlier.loading) earlier.show();
  });
  // Whether the last mark was placed while older entries were on their way.
  const placedLoading = useRef(false);
  const loadingNow = useEffectEvent(() => earlier.loading);
  useEffect(() => {
    if (mark === null || scroller === null) return;
    // Older entries that arrived were asked for: within reach, the first of them are shown.
    const arrived = placedLoading.current && !loadingNow();
    placedLoading.current = loadingNow();
    let near = false;
    let shown = false;
    const once = () => {
      if (shown) return;
      shown = true;
      show();
    };
    let placed = true;
    const watch = new IntersectionObserver(
      (changes) => {
        near = changes.at(-1)?.isIntersecting === true;
        // Said once the mark is placed: within reach then only if what is drawn is still short,
        // or older entries just arrived.
        const short = scroller.scrollHeight < 2 * scroller.clientHeight;
        if (near && (!placed || short || arrived)) once();
        placed = false;
      },
      { root: scroller, rootMargin: "100% 0px 0px 0px" },
    );
    const onScroll = () => {
      if (near) once();
    };
    watch.observe(mark);
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      watch.disconnect();
      scroller.removeEventListener("scroll", onScroll);
    };
  }, [mark, scroller]);
  return (
    <div className="flex justify-center pb-2 [overflow-anchor:none]">
      <div key={`${earlier.edge ?? ""}:${earlier.loading}`} ref={setMark} aria-hidden />
      <Button
        variant="ghost-muted"
        size="sm"
        aria-disabled={earlier.loading}
        onClick={() => {
          if (!earlier.loading) earlier.show();
        }}
      >
        {earlier.loading ? t("timeline.loadingOlder") : t("timeline.loadOlder")}
      </Button>
    </div>
  );
}
