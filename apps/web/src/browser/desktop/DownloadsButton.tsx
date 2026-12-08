// SPDX-License-Identifier: AGPL-3.0-or-later
import { Popover } from "@base-ui/react/popover";
import type { DesktopBrowserCommand, DesktopDownload } from "@j3-bots/desktop-bridge";
import { ArrowDownToLineIcon, FileIcon, FolderOpenIcon, TriangleAlertIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { useI18n } from "../../app/context";
import { Icon } from "../../components/ui/icon";
import { cn } from "../../lib/cn";
import { control, popup } from "./controls";
import { DownloadControls, DownloadRing, openable, useDownloadStatus } from "./downloads";
import { downloadsProgress, downloadsShown } from "./state";

// The downloads bubble, the person's downloads and the bots', from the bar's
// button, as Chrome's is. The button is there only while it matters
// (`downloadsShown`): its place in the bar opens and closes smoothly, and the
// address beside it gives way. While a download comes in a ring around it
// fills, or turns while the size is not known. A download the person begins
// opens the bubble by itself, which closes again a few seconds later unless
// the pointer or the keys are in it, as Chrome's does. Each row says how far
// its download came and how long it has left, and has what can be done with
// it; the whole list is the downloads page's.

/** How long the bubble that opened by itself stays, as Chrome's partial view does. */
const OPENED_ALONE_MS = 5_000;

export function DownloadsButton({
  downloads,
  unseen,
  command,
  open,
  alone,
  onOpen,
  onAll,
}: {
  readonly downloads: ReadonlyArray<DesktopDownload>;
  /** A download began or ended since the person last had the bubble open: a dot says so. */
  readonly unseen: boolean;
  readonly command: (command: DesktopBrowserCommand) => void;
  readonly open: boolean;
  /** It opened by itself, as a download began: it takes no keys, and closes on its own. */
  readonly alone: boolean;
  /** The bubble opens or closes, over the page. */
  readonly onOpen: (open: boolean) => void;
  /** Opens the downloads page. */
  readonly onAll: () => void;
}) {
  const { t } = useI18n();
  const status = useDownloadStatus();
  // The bubble still on screen as it closes, the pointer on the button, and the keys on it, as
  // the bubble gives them back as it closes: it stays for each.
  const [closing, setClosing] = useState(false);
  const [pointed, setPointed] = useState(false);
  const [focused, setFocused] = useState(false);
  const shown = downloadsShown(
    { downloads, downloadsUnseen: unseen },
    open || closing || pointed || focused,
  );
  const progress = downloadsProgress(downloads);
  const warned = downloads.some((download) => download.danger !== null);
  // Opened by itself, it closes a moment after the pointer and the keys last left it.
  const [pointerIn, setPointerIn] = useState(false);
  const [keysIn, setKeysIn] = useState(false);
  const held = pointerIn || keysIn;
  // However it closes, as the person leaves it, on its own time or from a row, it stays on screen
  // as it goes, and leaves nothing in it held. The keys go back to the button only when they were
  // in it: one that opened by itself and closes on its own leaves them where they are, in the page
  // or nowhere, as Chrome's does, where the popup would otherwise give them to the button.
  const [wasOpen, setWasOpen] = useState(open);
  const [keysBack, setKeysBack] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (!open) {
      setKeysBack(keysIn);
      setClosing(true);
      setPointerIn(false);
      setKeysIn(false);
    }
  }
  // Every download the bubble shows is seen: as it opens, and as it closes, which takes in
  // one that ended while it was open.
  useEffect(() => {
    if (open || closing) command({ _tag: "seeDownloads" });
  }, [open, closing, command]);
  useEffect(() => {
    if (!open || !alone || held) return;
    const timer = window.setTimeout(() => onOpen(false), OPENED_ALONE_MS);
    return () => window.clearTimeout(timer);
  }, [open, alone, held, onOpen]);
  return (
    <Popover.Root
      open={open}
      onOpenChange={onOpen}
      onOpenChangeComplete={(next) => {
        if (!next) setClosing(false);
      }}
    >
      <div
        // Hidden, it takes no room, and the keys and the pointer pass it by.
        inert={!shown}
        className={cn(
          // Hiding, it turns invisible only once it has closed; showing, at once.
          "grid shrink-0 transition-[grid-template-columns,opacity,margin,visibility] duration-(--duration-state) ease-out motion-reduce:transition-none",
          shown ? "grid-cols-[1fr] opacity-100" : "invisible -ms-0.5 grid-cols-[0fr] opacity-0",
        )}
        onPointerEnter={() => setPointed(true)}
        onPointerLeave={() => setPointed(false)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
      >
        <div className="min-w-0 overflow-hidden">
          <Popover.Trigger
            className={cn(control, "relative", warned && "text-destructive")}
            aria-label={t("desktopBrowser.downloads")}
          >
            <Icon icon={warned ? TriangleAlertIcon : ArrowDownToLineIcon} />
            {progress !== null && <DownloadRing progress={progress} size={28} />}
            {progress === null && unseen && !warned && (
              <span
                aria-hidden
                className="absolute end-1.5 top-1.5 size-1.5 rounded-full bg-foreground"
              />
            )}
          </Popover.Trigger>
        </div>
      </div>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="end" sideOffset={6} className="z-50">
          <Popover.Popup
            className={cn(popup, "w-88")}
            // Opened by itself, it leaves the keys where they were.
            initialFocus={!alone}
            finalFocus={keysBack}
            onPointerEnter={() => setPointerIn(true)}
            onPointerLeave={() => setPointerIn(false)}
            onFocus={() => setKeysIn(true)}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) setKeysIn(false);
            }}
          >
            <Popover.Title className="px-2.5 pt-1.5 pb-2 font-medium">
              {t("desktopBrowser.downloads.recent")}
            </Popover.Title>
            {downloads.length === 0 ? (
              <p className="px-2.5 pb-2 text-muted-foreground">
                {t("desktopBrowser.downloads.empty")}
              </p>
            ) : (
              <ul className="flex max-h-96 flex-col overflow-y-auto">
                {downloads.map((download) => (
                  <BubbleRow
                    key={download.id}
                    download={download}
                    status={status(download)}
                    command={command}
                  />
                ))}
              </ul>
            )}
            <div className="mt-1 border-t border-border px-1 pt-1.5">
              <button
                type="button"
                className="ink flex h-8 w-full items-center rounded-md px-1.5 text-start hover:bg-muted"
                onClick={() => {
                  onOpen(false);
                  onAll();
                }}
              >
                {t("desktopBrowser.downloads.all")}
              </button>
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

/**
 * A download in the bubble: its file's mark, with the ring of how far it came
 * while it comes in, its name and its line, and what can be done with it. A
 * file the person may open opens from the row.
 */
function BubbleRow({
  download,
  status,
  command,
}: {
  readonly download: DesktopDownload;
  readonly status: string;
  readonly command: (command: DesktopBrowserCommand) => void;
}) {
  const { t } = useI18n();
  const canOpen = openable(download);
  const coming = download.state === "progressing" || download.state === "paused";
  const what = (
    <>
      <span
        className={cn(
          "relative flex size-8 shrink-0 items-center justify-center",
          download.danger === null ? "text-muted-foreground" : "text-destructive",
        )}
      >
        <Icon icon={download.danger === null ? FileIcon : TriangleAlertIcon} />
        {coming && download.danger === null && (
          <DownloadRing
            progress={download.total > 0 ? download.received / download.total : "unknown"}
            size={32}
            muted={download.state === "paused"}
          />
        )}
      </span>
      <span className="flex min-w-0 flex-1 flex-col leading-tight">
        <span className={cn("truncate", download.state === "cancelled" && "line-through")}>
          {download.name}
        </span>
        <span
          className={cn(
            "truncate text-xs",
            download.danger === null ? "text-muted-foreground" : "text-destructive",
          )}
        >
          {status}
        </span>
      </span>
    </>
  );
  return (
    <li className="flex items-center gap-1 rounded-md pe-1 hover:bg-muted">
      {canOpen ? (
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 py-1.5 text-start outline-none focus-visible:outline-2 focus-visible:outline-accent"
          title={t("desktopBrowser.downloads.open")}
          onClick={() => command({ _tag: "openDownload", id: download.id })}
        >
          {what}
        </button>
      ) : (
        <span className="flex min-w-0 flex-1 items-center gap-2 px-1.5 py-1.5">{what}</span>
      )}
      <DownloadControls download={download} command={command} />
      {canOpen && (
        <button
          type="button"
          className={cn(control, "size-7")}
          aria-label={t("desktopBrowser.library.downloads.showIn", { name: download.name })}
          title={t("desktopBrowser.downloads.show")}
          onClick={() => command({ _tag: "showDownload", id: download.id })}
        >
          <Icon icon={FolderOpenIcon} size="sm" />
        </button>
      )}
    </li>
  );
}
