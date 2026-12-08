// SPDX-License-Identifier: AGPL-3.0-or-later
import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import type { BrowserExtensionId } from "@j3-bots/contracts";
import type { DesktopBrowserCommand, DesktopBrowserWindow } from "@j3-bots/desktop-bridge";
import type { DesktopExtension, ExtensionPanelStill } from "@j3-bots/desktop-bridge/extensions";
import { ChevronDownIcon, PuzzleIcon, XIcon } from "lucide-react";
import {
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useI18n } from "../../../app/context";
import { Icon } from "../../../components/ui/icon";
import { MenuItem, MenuSeparator } from "../../../components/ui/menu";
import { cn } from "../../../lib/cn";
import { useCovered } from "../../../lib/covered";
import {
  type DesktopExtensionsBridge,
  useDesktopExtensions,
} from "../../../live/desktopExtensions";
import { control, popup } from "../controls";
import { STILL_LINGERS_MS, useLingering } from "../lingering";
import { SIDE_PANEL_NAMES, type SidePanelKind } from "../sidePanel/kinds";

// An extension's side panel beside the tab in front (`chrome.sidePanel`), as
// Chrome has it: a header naming the extension, which picks among the panels
// that may show on the tab, and closes it; under it, the extension's page,
// which the app lays over the area this panel leaves for it, as it does the
// tab's page. Its left edge resizes it, and the width is kept. It shows in
// the place of the browser's own side panel, the reading list's or reader
// mode's, which its picker offers too: one panel at a time.

/** Chrome's side panel is never narrower than this, and opens at it. */
const MIN_WIDTH = 320;
/** What the page keeps beside the panel, however wide the person drags it. */
const PAGE_KEEPS = 360;
/** How far one arrow key moves the edge. */
const KEY_STEP = 16;
const WIDTH_KEY = "j3:side-panel-width";

const readWidth = (): number => {
  try {
    const kept = Number(localStorage.getItem(WIDTH_KEY));
    return Number.isFinite(kept) && kept >= MIN_WIDTH ? kept : MIN_WIDTH;
  } catch {
    // Storage can be unavailable: the panel opens at Chrome's width.
    return MIN_WIDTH;
  }
};
const keepWidth = (width: number) => {
  try {
    localStorage.setItem(WIDTH_KEY, String(Math.round(width)));
  } catch {
    // It is just not kept for the next time.
  }
};

export function ExtensionSidePanel({
  extensions,
  window: here,
  covered,
  builtIn,
  onBuiltIn,
  command,
  onCover,
}: {
  readonly extensions: DesktopExtensionsBridge;
  /** This browser window, whose panel it is. */
  readonly window: DesktopBrowserWindow | null;
  /** Something of the window lies over it, as over the tab. */
  readonly covered: boolean;
  /** The browser's own panels there are here: picked, one shows in place of this. */
  readonly builtIn: ReadonlyArray<SidePanelKind>;
  readonly onBuiltIn: (panel: SidePanelKind) => void;
  readonly command: (command: DesktopBrowserCommand) => void;
  /** Its menu opens, or its edge is dragged: over the pages, which step aside. */
  readonly onCover: (what: string, covers: boolean) => void;
}) {
  const shown = here?.sidePanel ?? null;
  const all = useDesktopExtensions(extensions)?.extensions ?? [];
  const extension = all.find((each) => each.id === shown);
  if (shown === null || extension === undefined) return null;
  return (
    <Panel
      extensions={extensions}
      extension={extension}
      choices={(here?.panels ?? []).flatMap((id) => all.find((each) => each.id === id) ?? [])}
      covered={covered}
      builtIn={builtIn}
      onBuiltIn={onBuiltIn}
      command={command}
      onCover={onCover}
    />
  );
}

function Panel({
  extensions,
  extension,
  choices,
  covered,
  builtIn,
  onBuiltIn,
  command,
  onCover,
}: {
  readonly extensions: DesktopExtensionsBridge;
  readonly extension: DesktopExtension;
  readonly choices: ReadonlyArray<DesktopExtension>;
  readonly covered: boolean;
  readonly builtIn: ReadonlyArray<SidePanelKind>;
  readonly onBuiltIn: (panel: SidePanelKind) => void;
  readonly command: (command: DesktopBrowserCommand) => void;
  readonly onCover: (what: string, covers: boolean) => void;
}) {
  const { t } = useI18n();
  const [width, setWidth] = useState(readWidth);
  const [area, setArea] = useState<HTMLDivElement | null>(null);
  const underDialog = useCovered(area);
  const hidden = covered || underDialog;
  const stillShown = useLingering(hidden, STILL_LINGERS_MS);
  const still = usePanelStill(extensions, extension.id);
  const choose = (id: BrowserExtensionId | null) => command({ _tag: "sidePanel", extension: id });

  useLayoutEffect(() => {
    const element = area;
    if (element === null) return;
    let last = "";
    const report = () => {
      const { left, top, width: wide, height } = element.getBoundingClientRect();
      const said = `${left} ${top} ${wide} ${height} ${hidden}`;
      if (said === last) return;
      last = said;
      extensions.placePanel({
        bounds: wide > 0 && height > 0 ? { x: left, y: top, width: wide, height } : null,
        covered: hidden,
      });
    };
    report();
    const observer = new ResizeObserver(report);
    observer.observe(element);
    window.addEventListener("resize", report);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", report);
    };
  }, [extensions, area, hidden]);
  // Gone, the panel is drawn nowhere in this window.
  useEffect(() => () => extensions.placePanel({ bounds: null, covered: false }), [extensions]);

  // The edge is dragged over the pages, which hold the pointer while they show: they step aside.
  const drag = useRef<{ readonly x: number; readonly width: number } | null>(null);
  const grabbed = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, width };
    onCover("sidePanelEdge", true);
  };
  const dragged = (event: PointerEvent<HTMLDivElement>) => {
    const from = drag.current;
    if (from !== null) setWidth(Math.max(MIN_WIDTH, from.width + from.x - event.clientX));
  };
  const dropped = () => {
    if (drag.current === null) return;
    drag.current = null;
    onCover("sidePanelEdge", false);
    keepWidth(width);
  };
  const keyed = (event: KeyboardEvent<HTMLDivElement>) => {
    const step =
      event.key === "ArrowLeft" ? KEY_STEP : event.key === "ArrowRight" ? -KEY_STEP : null;
    if (step === null) return;
    event.preventDefault();
    const next = Math.max(MIN_WIDTH, width + step);
    setWidth(next);
    keepWidth(next);
  };

  return (
    <aside
      aria-label={t("desktopBrowser.sidePanel")}
      className="relative flex min-h-0 shrink-0 flex-col border-s border-border bg-background"
      style={{ width, maxWidth: `calc(100% - ${PAGE_KEEPS}px)`, minWidth: MIN_WIDTH }}
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={t("desktopBrowser.sidePanel.resize")}
        aria-valuemin={MIN_WIDTH}
        aria-valuenow={Math.round(width)}
        tabIndex={0}
        className="absolute inset-y-0 -start-1 z-10 w-2 cursor-col-resize outline-none focus-visible:bg-accent/40"
        onPointerDown={grabbed}
        onPointerMove={dragged}
        onPointerUp={dropped}
        onPointerCancel={dropped}
        onLostPointerCapture={dropped}
        onKeyDown={keyed}
      />
      <div className="flex h-10 shrink-0 items-center gap-1 ps-2 pe-1">
        <MenuPrimitive.Root onOpenChange={(open) => onCover("sidePanelMenu", open)}>
          <MenuPrimitive.Trigger
            className="flex h-8 min-w-0 items-center gap-2 rounded-md px-2 text-sm font-medium outline-none hover:bg-muted focus-visible:outline-2 focus-visible:outline-accent"
            aria-label={t("desktopBrowser.sidePanel.choose")}
          >
            <ExtensionIcon extension={extension} />
            <span className="truncate">{extension.name}</span>
            <Icon icon={ChevronDownIcon} className="text-muted-foreground" />
          </MenuPrimitive.Trigger>
          <MenuPrimitive.Portal>
            <MenuPrimitive.Positioner side="bottom" align="start" sideOffset={4} className="z-50">
              <MenuPrimitive.Popup className={cn(popup, "min-w-56")}>
                {choices.map((each) => (
                  <MenuItem
                    key={each.id}
                    icon={<ExtensionIcon extension={each} />}
                    checked={each.id === extension.id}
                    onClick={() => choose(each.id)}
                  >
                    {each.name}
                  </MenuItem>
                ))}
                {builtIn.length > 0 && <MenuSeparator />}
                {builtIn.map((each) => (
                  <MenuItem key={each} onClick={() => onBuiltIn(each)}>
                    {t(SIDE_PANEL_NAMES[each])}
                  </MenuItem>
                ))}
              </MenuPrimitive.Popup>
            </MenuPrimitive.Positioner>
          </MenuPrimitive.Portal>
        </MenuPrimitive.Root>
        <span className="flex-1" />
        <button
          type="button"
          className={control}
          aria-label={t("desktopBrowser.sidePanel.close")}
          title={t("desktopBrowser.sidePanel.close")}
          onClick={() => choose(null)}
        >
          <Icon icon={XIcon} />
        </button>
      </div>
      <div ref={setArea} className="relative min-h-0 flex-1">
        {/* Under the page's view once it is back, until its first frame is drawn. */}
        {stillShown && still !== null && (
          <img
            src={still}
            alt=""
            draggable={false}
            className="absolute inset-0 size-full object-cover object-top-left"
          />
        )}
      </div>
    </aside>
  );
}

function ExtensionIcon({ extension }: { readonly extension: DesktopExtension }) {
  return extension.icon === null ? (
    <Icon icon={PuzzleIcon} />
  ) : (
    <img alt="" src={extension.icon} className="size-4 shrink-0" />
  );
}

/** The still picture of `extension`'s panel the app sent while the window covers it. */
function usePanelStill(
  extensions: DesktopExtensionsBridge,
  extension: BrowserExtensionId,
): string | null {
  const [still, setStill] = useState<ExtensionPanelStill | null>(null);
  useEffect(() => extensions.onPanelStill(setStill), [extensions]);
  return still !== null && still.extension === extension ? still.image : null;
}
