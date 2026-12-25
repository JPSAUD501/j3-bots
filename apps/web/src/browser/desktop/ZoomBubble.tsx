// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserTabRef } from "@j3-bots/contracts";
import type { DesktopBrowserCommand, DesktopBrowserTab } from "@j3-bots/desktop-bridge";
import { MinusIcon, PlusIcon, ZoomInIcon, ZoomOutIcon } from "lucide-react";
import { type Ref, useState } from "react";
import { useI18n } from "../../app/context";
import { Button } from "../../components/ui/button";
import { Icon } from "../../components/ui/icon";
import { cn } from "../../lib/cn";
import type { DesktopBrowserBridge } from "../../live/desktop";
import { After, type BubblePlace, PageBubble } from "./PageBubble";

// The page's zoom, as Chrome's: a magnifier at the end of the address while
// the zoom is not 100%, and a bubble under it with the zoom, − and + and
// Reset. Zooming with the keys or the wheel opens it, and it closes by itself
// a moment after, unless the pointer is on it; a click on the magnifier opens
// it until the person clicks elsewhere. The menu, which shows the zoom
// itself, opens none, as Chrome's does not.

/** How long the bubble a key opened stays, as Chrome's does, unless the pointer is on it. */
const SHOWN_MS = 2_000;

/** The zoom's bubble, open on a tab: by a key, which closes it soon, or by a click, which keeps it. */
export interface ZoomShown {
  readonly tab: BrowserTabRef;
  readonly kept: boolean;
  /** Counts each zoom by a key: each one keeps the bubble a moment longer. */
  readonly times: number;
}

/** The magnifier at the end of the address: the bar shows it while the zoom is not 100%, or its bubble is open. */
export function ZoomIcon({
  tab,
  open,
  anchor,
  onPress,
}: {
  readonly tab: DesktopBrowserTab;
  readonly open: boolean;
  readonly anchor: Ref<HTMLButtonElement>;
  /** Pressed: by the keyboard (`keys`), whose bubble takes the keys, or the pointer. */
  readonly onPress: (keys: boolean) => void;
}) {
  const { t } = useI18n();
  const label = t("desktopBrowser.zoom.icon", { percent: String(tab.zoom) });
  return (
    <button
      ref={anchor}
      type="button"
      className={cn(
        "ink inline-flex size-6 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none hover:bg-muted-strong hover:text-foreground focus-visible:outline-2 focus-visible:outline-accent",
        open && "bg-muted-strong text-foreground",
      )}
      aria-label={label}
      aria-expanded={open}
      title={label}
      onClick={(event) => onPress(event.detail === 0)}
    >
      <Icon icon={tab.zoom < 100 ? ZoomOutIcon : ZoomInIcon} size="sm" />
    </button>
  );
}

export function ZoomBubble({
  bridge,
  tab,
  shown,
  anchor,
  area,
  inPage,
  focus,
  command,
  onClose,
  onLeave,
}: {
  readonly bridge: DesktopBrowserBridge;
  readonly tab: DesktopBrowserTab | null;
  /** The bubble open on the tab in front, or `null`. */
  readonly shown: ZoomShown | null;
  /** The magnifier, which it hangs under; without one, as in full screen, it is in the page's corner. */
  readonly anchor: HTMLElement | null;
  readonly area: HTMLElement | null;
  readonly inPage: boolean;
  /** Each new value has it take the keys, as a click or a key on the magnifier asks. */
  readonly focus: number | null;
  readonly command: (command: DesktopBrowserCommand) => void;
  readonly onClose: () => void;
  /** One kept open lost the keys, as with a click elsewhere: it closes. */
  readonly onLeave: () => void;
}) {
  const { t } = useI18n();
  const [over, setOver] = useState(false);
  const open = shown !== null && tab !== null && shown.tab === tab.ref;
  // Opened by a key, it goes a moment after the last zoom, or after the pointer leaves it.
  const closesSoon = open && !shown.kept && !over;
  // The last zoom it showed, while it fades out after its tab went.
  const [zoom, setZoom] = useState(tab?.zoom ?? 100);
  if (open && tab.zoom !== zoom) setZoom(tab.zoom);
  const place: BubblePlace =
    anchor === null ? { at: "corner", area, align: "end" } : { at: "under", anchor, align: "end" };
  const zoomTo = (to: "in" | "out" | "reset") => {
    if (tab !== null) command({ _tag: "zoom", tab: tab.ref, to });
  };
  const step =
    "inline-flex size-8 shrink-0 items-center justify-center rounded-full text-foreground transition-colors duration-(--duration-fast) outline-none hover:bg-muted focus-visible:outline-2 focus-visible:outline-accent motion-reduce:transition-none";
  return (
    <>
      {closesSoon && (
        // Each zoom by a key starts the wait again.
        <After key={shown.times} ms={SHOWN_MS} then={onClose} />
      )}
      <PageBubble
        bridge={bridge}
        bubble="zoom"
        open={open}
        place={place}
        focus={focus}
        inPage={inPage}
        label={t("desktopBrowser.menu.zoom")}
        onLeave={() => {
          if (shown?.kept === true) onLeave();
        }}
        onEscape={onClose}
        onPointer={setOver}
        className="flex items-center gap-1 py-1.5 ps-3 pe-1.5"
      >
        <span role="status" className="w-12 tabular-nums">
          {zoom}%
        </span>
        <button
          type="button"
          className={step}
          aria-label={t("desktopBrowser.menu.zoomOut")}
          title={t("desktopBrowser.menu.zoomOut")}
          onClick={() => zoomTo("out")}
        >
          <Icon icon={MinusIcon} />
        </button>
        <button
          type="button"
          className={step}
          aria-label={t("desktopBrowser.menu.zoomIn")}
          title={t("desktopBrowser.menu.zoomIn")}
          onClick={() => zoomTo("in")}
        >
          <Icon icon={PlusIcon} />
        </button>
        <Button size="sm" className="ms-1" disabled={zoom === 100} onClick={() => zoomTo("reset")}>
          {t("desktopBrowser.zoom.reset")}
        </Button>
      </PageBubble>
    </>
  );
}
