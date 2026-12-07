// SPDX-License-Identifier: AGPL-3.0-or-later
import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import type { BrowserTabRef } from "@j3-bots/contracts";
import type {
  BrowserTabHistory,
  DesktopBrowserCommand,
  DesktopBrowserTab,
} from "@j3-bots/desktop-bridge";
import { ArrowLeftIcon, ArrowRightIcon, HistoryIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "../../app/context";
import { Icon } from "../../components/ui/icon";
import { MenuItem, MenuSeparator } from "../../components/ui/menu";
import { cn } from "../../lib/cn";
import type { DesktopBrowserBridge } from "../../live/desktop";
import { control, popup } from "./controls";
import { SiteTile } from "./SiteTile";

// The back and forward buttons, as Chrome's: a click goes one page, and a
// right-click or a press held on the button opens the list of the pages that
// way, nearest first, each with its site's icon; picking one goes straight
// there. Under the list, the whole history.

/** How long a press is held on the button before its list opens. */
const HOLD_MS = 500;

/** The most pages a list shows, as Chrome's (`kMaxHistoryItems`). */
const MAX_ROWS = 12;

/** A row of the list: the page, and where it is in the tab's history. */
interface Row {
  readonly index: number;
  readonly url: string;
  readonly title: string;
  readonly icon: BrowserTabHistory["entries"][number]["icon"];
}

/** The pages `way` of the one the tab shows, nearest first. */
const rowsOf = (history: BrowserTabHistory, way: "back" | "forward"): ReadonlyArray<Row> => {
  const rows = history.entries.map((entry, index) => ({ ...entry, index }));
  return way === "back"
    ? rows.slice(Math.max(0, history.active - MAX_ROWS), history.active).toReversed()
    : rows.slice(history.active + 1, history.active + 1 + MAX_ROWS);
};

export function HistoryButton({
  way,
  bridge,
  tab,
  command,
  onHistory,
  onOpen,
}: {
  readonly way: "back" | "forward";
  readonly bridge: DesktopBrowserBridge;
  readonly tab: DesktopBrowserTab | null;
  readonly command: (command: DesktopBrowserCommand) => void;
  /** Opens the history page, from the list's last row. */
  readonly onHistory: () => void;
  /** The list opens or closes, over the page. */
  readonly onOpen: (open: boolean) => void;
}) {
  const { t } = useI18n();
  const button = useRef<HTMLButtonElement>(null);
  const holding = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The press that opened the list ends in a click, which must not also go a page.
  const heldOpen = useRef(false);
  // The list, for the tab it was opened on: another tab in front, and it closes.
  const [list, setList] = useState<{
    readonly tab: BrowserTabRef;
    readonly rows: ReadonlyArray<Row>;
  } | null>(null);
  const open = list !== null && tab !== null && list.tab === tab.ref;
  if (list !== null && !open) setList(null);
  useEffect(() => {
    onOpen(open);
  }, [onOpen, open]);
  useEffect(() => () => onOpen(false), [onOpen]);
  const able = way === "back" ? tab?.canGoBack === true : tab?.canGoForward === true;

  const stopHolding = () => {
    if (holding.current !== null) clearTimeout(holding.current);
    holding.current = null;
  };
  // A hold under way when the button goes opens nothing.
  useEffect(
    () => () => {
      if (holding.current !== null) clearTimeout(holding.current);
    },
    [],
  );
  const showList = () => {
    if (tab === null) return;
    const on = tab.ref;
    void bridge.tabHistory(on).then((history) => {
      const rows = history === null ? [] : rowsOf(history, way);
      if (rows.length > 0) setList({ tab: on, rows });
    });
  };

  return (
    <MenuPrimitive.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) setList(null);
      }}
    >
      <button
        ref={button}
        type="button"
        className={control}
        aria-label={t(way === "back" ? "desktopBrowser.back" : "desktopBrowser.forward")}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={!able}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          heldOpen.current = false;
          stopHolding();
          holding.current = setTimeout(() => {
            holding.current = null;
            heldOpen.current = true;
            showList();
          }, HOLD_MS);
        }}
        onPointerUp={stopHolding}
        onPointerLeave={stopHolding}
        onPointerCancel={stopHolding}
        onContextMenu={(event) => {
          event.preventDefault();
          stopHolding();
          showList();
        }}
        onClick={() => {
          if (heldOpen.current) {
            heldOpen.current = false;
            return;
          }
          if (tab !== null) command({ _tag: way, tab: tab.ref });
        }}
      >
        <Icon icon={way === "back" ? ArrowLeftIcon : ArrowRightIcon} className="rtl:-scale-x-100" />
      </button>
      <MenuPrimitive.Portal>
        <MenuPrimitive.Positioner
          anchor={button}
          side="bottom"
          align="start"
          sideOffset={4}
          collisionPadding={8}
          className="z-50"
        >
          <MenuPrimitive.Popup className={cn(popup, "max-w-96 min-w-64")}>
            {list?.rows.map((row) => (
              <MenuItem
                key={row.index}
                icon={
                  <SiteTile url={row.url} title={row.title} icon={row.icon} className="size-4" />
                }
                onClick={() => {
                  if (tab !== null) command({ _tag: "goToEntry", tab: tab.ref, index: row.index });
                }}
              >
                <span className="truncate">
                  {row.url === ""
                    ? t("desktopBrowser.newTab")
                    : row.title.trim() === ""
                      ? row.url
                      : row.title}
                </span>
              </MenuItem>
            ))}
            <MenuSeparator />
            <MenuItem icon={<Icon icon={HistoryIcon} />} onClick={onHistory}>
              {t("desktopBrowser.history.showAll")}
            </MenuItem>
          </MenuPrimitive.Popup>
        </MenuPrimitive.Positioner>
      </MenuPrimitive.Portal>
    </MenuPrimitive.Root>
  );
}
