// SPDX-License-Identifier: AGPL-3.0-or-later
import { Popover } from "@base-ui/react/popover";
import { siteOf } from "@j3-bots/client-runtime/presentation";
import type { BrowserTabRef } from "@j3-bots/contracts";
import type { DesktopBrowserCommand, DesktopBrowserTab } from "@j3-bots/desktop-bridge";
import { ChevronDownIcon, EyeOffIcon } from "lucide-react";
import { useId, useRef, useState } from "react";
import { useI18n } from "../../app/context";
import { cn } from "../../lib/cn";
import { keys, onMac, popup } from "./controls";
import type { BarPresence } from "./presence/bar";
import { SiteTile } from "./SiteTile";
import { usePageNamer } from "./internal/InternalPage";
import { tabName } from "./state";

// Every tab, in a list to find one by its title, its site or the bots on
// it: the strip's button opens it, and so does Ctrl+Shift+A. The tab picked
// comes in front.

/** Whether `tab` is one `words` finds: each word in its title, its address or a bot's name. */
const finds = (
  tab: DesktopBrowserTab,
  names: ReadonlyArray<string>,
  words: ReadonlyArray<string>,
) => {
  const text = [tab.title, tab.url, siteOf(tab.url), ...names].join(" ").toLocaleLowerCase();
  return words.every((word) => text.includes(word));
};

export function TabSearch({
  tabs,
  front,
  presence,
  open,
  onOpen,
  command,
}: {
  readonly tabs: ReadonlyArray<DesktopBrowserTab>;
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
  const listed = tabs.filter((tab) => finds(tab, presence?.names(tab.ref) ?? [], words));
  const shown = Math.min(active, Math.max(0, listed.length - 1));

  const pick = (tab: DesktopBrowserTab) => {
    command({ _tag: "show", tab: tab.ref });
    onOpen(false);
  };

  return (
    <Popover.Root open={open} onOpenChange={onOpen}>
      <Popover.Trigger
        className="pressable-round mb-1 inline-flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground data-popup-open:bg-muted data-popup-open:text-foreground [&_svg]:size-4"
        aria-label={t("desktopBrowser.tabStrip.search")}
        title={`${t("desktopBrowser.tabStrip.search")} (${keys(onMac, "Ctrl", "Shift", "A")})`}
      >
        <ChevronDownIcon />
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
                  const tab = listed[shown];
                  if (tab !== undefined) pick(tab);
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
                {listed.map((tab, index) => (
                  <div
                    key={tab.ref}
                    id={`${list}-${index}`}
                    role="option"
                    aria-selected={index === shown}
                    onPointerMove={() => setActive(index)}
                    onClick={() => pick(tab)}
                    className={cn(
                      "flex h-11 cursor-default items-center gap-2.5 rounded-md px-2.5",
                      index === shown && "bg-muted",
                    )}
                  >
                    <SiteTile url={tab.url} title={tab.title} icon={tab.icon} />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className={cn("truncate", tab.ref === front && "font-medium")}>
                        {tabName(tab, named)}
                      </span>
                      <span className="truncate text-xs text-muted-foreground">
                        {siteOf(tab.url)}
                      </span>
                    </span>
                    {tab.private && (
                      <EyeOffIcon
                        aria-label={t("desktopBrowser.private")}
                        className="size-3.5 shrink-0"
                      />
                    )}
                    {presence?.faces(tab.ref)}
                  </div>
                ))}
              </div>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
