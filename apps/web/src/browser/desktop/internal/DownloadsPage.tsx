// SPDX-License-Identifier: AGPL-3.0-or-later
import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import type { DesktopBrowserCommand, DesktopDownload } from "@j3-bots/desktop-bridge";
import { siteOf } from "@j3-bots/client-runtime/presentation";
import {
  ArrowDownToLineIcon,
  EllipsisIcon,
  FileIcon,
  SearchIcon,
  SearchXIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "../../../app/context";
import { Button } from "../../../components/ui/button";
import { EmptyState } from "../../../components/ui/empty";
import { lineField } from "../../../components/ui/field";
import { Icon } from "../../../components/ui/icon";
import { MenuItem, MenuPopup } from "../../../components/ui/menu";
import { writeClipboard } from "../../../lib/clipboard";
import { cn } from "../../../lib/cn";
import type { DesktopBrowserBridge } from "../../../live/desktop";
import type { OpenBookmark } from "../bookmarks/BookmarksBar";
import { DownloadBar, DownloadControls, openable, useDownloadStatus } from "../downloads";
import { useDesktopBrowser } from "../state";
import { byDay, useDayName } from "./days";

// The downloads, a page of the app's own in a tab, as Chrome's: every one
// the browser keeps, the latest first, by day, found by the words of a name
// or an address. Each opens, shows in its folder, is dragged out as the file
// it is, and is paused, resumed, cancelled or tried again as its bubble row
// is; its link is copied, and it is taken off the list, one at a time or
// all at once. The files stay.

/** How long typing rests before the search runs. */
const TYPING_MS = 150;

export function DownloadsPage({
  bridge,
  command,
  onOpen,
}: {
  readonly bridge: DesktopBrowserBridge;
  readonly command: (command: DesktopBrowserCommand) => void;
  readonly onOpen: OpenBookmark;
}) {
  const { t } = useI18n();
  const state = useDesktopBrowser(bridge);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<ReadonlyArray<DesktopDownload> | null>(null);
  // The fresh read asked for: an answer to an older one is not shown.
  const asked = useRef(0);
  // The downloads found, once typing rests, and again whenever one is added, ends or goes.
  useEffect(() => {
    const read = () => {
      const mine = ++asked.current;
      void bridge.downloads({ text: query.trim() }).then((page) => {
        if (mine === asked.current) setFound(page?.downloads ?? []);
      });
    };
    const timer = window.setTimeout(read, TYPING_MS);
    let seen: number | null = null;
    void bridge.state().then((now) => {
      seen ??= now?.downloadList ?? null;
    });
    const stop = bridge.onChange((now) => {
      if (seen !== null && now.downloadList !== seen) read();
      seen = now.downloadList;
    });
    return () => {
      window.clearTimeout(timer);
      stop();
    };
  }, [bridge, query]);

  // Those coming in, as the browser says how far they are now.
  const now = new Map((state?.downloads ?? []).map((download) => [download.id, download]));
  const downloads = (found ?? []).map((download) => now.get(download.id) ?? download);
  const days = byDay(downloads);
  const dayName = useDayName();
  const searching = query.trim() !== "";
  const ended = downloads.some(
    (download) => download.state !== "progressing" && download.state !== "paused",
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="border-b border-border px-4 py-3">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center gap-3 ps-3">
          <h1 className="display-type text-xl">{t("desktopBrowser.downloads")}</h1>
          <label className="relative ms-auto w-full max-w-xs">
            <span className="sr-only">{t("desktopBrowser.downloads.search")}</span>
            <Icon
              icon={SearchIcon}
              className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-muted-foreground"
            />
            <input
              type="search"
              className={cn(lineField, "ps-9")}
              placeholder={t("desktopBrowser.downloads.search")}
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
            />
          </label>
          <Button
            size="sm"
            disabled={!ended || searching}
            onClick={() => command({ _tag: "clearDownloads" })}
          >
            {t("desktopBrowser.downloads.clearAll")}
          </Button>
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {found !== null && downloads.length === 0 ? (
          searching ? (
            <EmptyState
              icon={SearchXIcon}
              title={t("desktopBrowser.downloads.noMatch", { text: query.trim() })}
            />
          ) : (
            <EmptyState
              icon={ArrowDownToLineIcon}
              title={t("desktopBrowser.downloads.empty")}
              body={t("desktopBrowser.downloads.emptyHint")}
            />
          )
        ) : (
          <div className="mx-auto flex max-w-3xl flex-col gap-5">
            {days.map((day) => (
              <section key={day.key} aria-label={dayName(day.at)}>
                <h2 className="px-3 pb-1 text-xs font-medium text-muted-foreground">
                  {dayName(day.at)}
                </h2>
                <ul className="flex flex-col gap-1">
                  {day.rows.map((download) => (
                    <PageRow
                      key={download.id}
                      download={download}
                      command={command}
                      onOpen={onOpen}
                    />
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * A download on the page: its file's mark, its name, which opens the file,
 * and the site it came from, which opens the address it came from; its line,
 * with a bar while it comes in; and what can be done with it.
 */
function PageRow({
  download,
  command,
  onOpen,
}: {
  readonly download: DesktopDownload;
  readonly command: (command: DesktopBrowserCommand) => void;
  readonly onOpen: OpenBookmark;
}) {
  const { t } = useI18n();
  const status = useDownloadStatus();
  const { id, name, url } = download;
  const canOpen = openable(download);
  const coming = download.state === "progressing" || download.state === "paused";
  const warned = download.danger !== null;
  return (
    <li
      className="flex items-start gap-3 rounded-md px-3 py-2.5 hover:bg-muted"
      // A file that is in is dragged out of the window as the file it is, as from Chrome's page.
      draggable={canOpen}
      onDragStart={(event) => {
        if (!canOpen) return;
        event.preventDefault();
        command({ _tag: "dragDownload", id });
      }}
    >
      <span
        className={cn(
          "flex size-8 shrink-0 items-center justify-center",
          warned ? "text-destructive" : "text-muted-foreground",
        )}
      >
        <Icon icon={warned ? TriangleAlertIcon : FileIcon} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {canOpen ? (
          <button
            type="button"
            className="self-start truncate text-start text-sm font-medium outline-none hover:underline focus-visible:outline-2 focus-visible:outline-accent"
            onClick={() => command({ _tag: "openDownload", id })}
          >
            {name}
          </button>
        ) : (
          <span
            className={cn(
              "truncate text-sm font-medium",
              download.state === "cancelled" && "text-muted-foreground line-through",
            )}
          >
            {name}
          </span>
        )}
        {url !== "" && (
          <button
            type="button"
            className="self-start truncate text-start text-xs text-muted-foreground outline-none hover:underline focus-visible:outline-2 focus-visible:outline-accent"
            title={url}
            onClick={() => onOpen(url, true)}
            onAuxClick={(event) => {
              if (event.button === 1) onOpen(url, true);
            }}
          >
            {siteOf(url) || url}
          </button>
        )}
        {coming && !warned && <DownloadBar download={download} />}
        <span className={cn("text-xs", warned ? "text-destructive" : "text-muted-foreground")}>
          {status(download)}
        </span>
        {canOpen && (
          <button
            type="button"
            className="self-start text-xs font-medium outline-none hover:underline focus-visible:outline-2 focus-visible:outline-accent"
            aria-label={t("desktopBrowser.library.downloads.showIn", { name })}
            onClick={() => command({ _tag: "showDownload", id })}
          >
            {t("desktopBrowser.downloads.show")}
          </button>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <DownloadControls download={download} command={command} />
        <MenuPrimitive.Root>
          <MenuPrimitive.Trigger
            className="pressable-round inline-flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted-strong hover:text-foreground"
            aria-label={t("desktopBrowser.library.actions", { name })}
          >
            <Icon icon={EllipsisIcon} />
          </MenuPrimitive.Trigger>
          <MenuPopup side="bottom" align="end">
            {url !== "" && (
              <MenuItem onClick={() => void writeClipboard(url)}>
                {t("desktopBrowser.downloads.copyLink")}
              </MenuItem>
            )}
            <MenuItem disabled={coming} onClick={() => command({ _tag: "removeDownload", id })}>
              {t("desktopBrowser.downloads.remove")}
            </MenuItem>
          </MenuPopup>
        </MenuPrimitive.Root>
      </div>
    </li>
  );
}
