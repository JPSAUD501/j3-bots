// SPDX-License-Identifier: AGPL-3.0-or-later
import { Popover } from "@base-ui/react/popover";
import { siteOf } from "@j3-bots/client-runtime/presentation";
import type { BrowserTabRef } from "@j3-bots/contracts";
import type {
  DesktopBrowserCommand,
  DesktopBrowserTab,
  DesktopClosed,
} from "@j3-bots/desktop-bridge";
import { ChevronDownIcon } from "lucide-react";
import { useId, useRef, useState } from "react";
import { useI18n } from "../../app/context";
import { cn } from "../../lib/cn";
import { keys, onMac, popup } from "./controls";
import { type BarPresence, ListedTabIcon } from "./presence/bar";
import { usePageNamer } from "./internal/InternalPage";
import { ClosedRow, closedText } from "./RecentlyClosed";
import { tabName } from "./state";
import { Icon } from "../../components/ui/icon";

// Every tab, in a list to find one by its title, its site or the bots on
// it, and after them what was closed, as Chrome's tab search: the strip's
// button opens it, and so does Ctrl+Shift+A. The tab picked comes in front;
// what was closed, picked, opens again.

/** Whether `tab` is one `words` finds: each word in its title, its address or a bot's name. */
const finds = (
  tab: DesktopBrowserTab,
  names: ReadonlyArray<string>,
  words: ReadonlyArray<string>,
) => {
  const text = [tab.title, tab.url, siteOf(tab.url), ...names].join(" ").toLocaleLowerCase();
  return words.every((word) => text.includes(word));
};

/** A row of the list: an open tab, or something closed. */
type Row =
  | { readonly _tag: "open"; readonly tab: DesktopBrowserTab }
  | { readonly _tag: "closed"; readonly entry: DesktopClosed };

export function TabSearch({
  tabs,
  closed = [],
  front,
  presence,
  open,
  onOpen,
  command,
}: {
  readonly tabs: ReadonlyArray<DesktopBrowserTab>;
  /** What was closed that can be opened again, the last closed first. */
  readonly closed?: ReadonlyArray<DesktopClosed> | undefined;
  readonly front: BrowserTabRef | null;
  readonly presence?: BarPresence | undefined;
  readonly open: boolean;
  readonly onOpen: (open: boolean) => void;
  readonly command: (command: DesktopBrowserCommand) => void;
}) {
  const { t } = useI18n();
  const named = usePageNamer();
  const field = useRef<HTMLInputElement>(null);
  const list = useId();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  // Each opening starts afresh, whether the button or the keys opened it.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setQuery("");
      setActive(0);
    }
  }
  const words = query
    .toLocaleLowerCase()
    .split(/\s+/)
    .filter((word) => word !== "");
  const openListed = tabs.filter((tab) => finds(tab, presence?.names(tab.ref) ?? [], words));
  const gone = closed.filter((entry) => {
    const text = closedText(entry).toLocaleLowerCase();
    return words.every((word) => text.includes(word));
  });
  const listed: ReadonlyArray<Row> = [
    ...openListed.map((tab) => ({ _tag: "open", tab }) as const),
    ...gone.map((entry) => ({ _tag: "closed", entry }) as const),
  ];
  const shown = Math.min(active, Math.max(0, listed.length - 1));

  const pick = (row: Row) => {
    command(
      row._tag === "open"
        ? { _tag: "show", tab: row.tab.ref }
        : { _tag: "reopen", entry: row.entry.id },
    );
    onOpen(false);
  };
  const option = (row: Row, index: number) => ({
    id: `${list}-${index}`,
    role: "option" as const,
    "aria-selected": index === shown,
    onPointerMove: () => setActive(index),
    onClick: () => pick(row),
  });

  return (
    <Popover.Root open={open} onOpenChange={onOpen}>
      <Popover.Trigger
        className="ink mb-1 inline-flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground data-popup-open:bg-muted data-popup-open:text-foreground"
        aria-label={t("desktopBrowser.tabStrip.search")}
        title={`${t("desktopBrowser.tabStrip.search")} (${keys(onMac, "Ctrl", "Shift", "A")})`}
      >
        <Icon icon={ChevronDownIcon} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="end" sideOffset={6} className="z-50">
          <Popover.Popup
            initialFocus={field}
            className={cn(
              popup,
              "flex w-96 max-w-[calc(100vw-1rem)] flex-col motion-reduce:transition-none",
            )}
          >
            <Popover.Title className="sr-only">{t("desktopBrowser.tabStrip.search")}</Popover.Title>
            <input
              ref={field}
              type="search"
              role="combobox"
              aria-expanded
              aria-controls={listed.length === 0 ? undefined : list}
              aria-activedescendant={listed[shown] === undefined ? undefined : `${list}-${shown}`}
              aria-label={t("desktopBrowser.tabStrip.search.field")}
              placeholder={t("desktopBrowser.tabStrip.search.field")}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setActive(0);
              }}
              onKeyDown={(event) => {
                if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                  event.preventDefault();
                  const step = event.key === "ArrowDown" ? 1 : -1;
                  if (listed.length > 0) setActive((shown + step + listed.length) % listed.length);
                } else if (event.key === "Enter") {
                  event.preventDefault();
                  const row = listed[shown];
                  if (row !== undefined) pick(row);
                }
              }}
              className="mb-1.5 h-9 w-full rounded-md bg-muted px-3 text-sm outline-none placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-accent"
            />
            {listed.length === 0 ? (
              <p className="px-2.5 py-2 text-muted-foreground">
                {t("desktopBrowser.tabStrip.search.none")}
              </p>
            ) : (
              <div
                id={list}
                role="listbox"
                aria-label={t("desktopBrowser.tabs")}
                className="flex max-h-96 flex-col overflow-y-auto"
              >
                {openListed.map((tab, index) => (
                  <div
                    key={tab.ref}
                    {...option({ _tag: "open", tab }, index)}
                    className={cn(
                      "flex h-11 cursor-default items-center gap-2.5 rounded-md px-2.5",
                      index === shown && "bg-muted",
                    )}
                  >
                    <ListedTabIcon tab={tab} face={presence?.face(tab.ref) ?? null} />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className={cn("truncate", tab.ref === front && "font-medium")}>
                        {tabName(tab, named)}
                      </span>
                      <span className="truncate text-xs text-muted-foreground">
                        {siteOf(tab.url)}
                      </span>
                    </span>
                  </div>
                ))}
                {gone.length > 0 && (
                  <div role="group" aria-labelledby={`${list}-closed`} className="flex flex-col">
                    <span
                      id={`${list}-closed`}
                      className="px-2.5 pt-2.5 pb-1 text-xs text-muted-foreground"
                    >
                      {t("desktopBrowser.menu.recentlyClosed")}
                    </span>
                    {gone.map((entry, at) => {
                      const index = openListed.length + at;
                      return (
                        <div
                          key={entry.id}
                          {...option({ _tag: "closed", entry }, index)}
                          className={cn(
                            "flex h-9 cursor-default items-center rounded-md px-2.5",
                            index === shown && "bg-muted",
                          )}
                        >
                          <ClosedRow entry={entry} named={named} />
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
