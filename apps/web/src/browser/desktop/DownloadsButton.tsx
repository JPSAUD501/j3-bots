// SPDX-License-Identifier: AGPL-3.0-or-later
import { Popover } from "@base-ui/react/popover";
import type { DesktopBrowserCommand, DesktopDownload } from "@j3-bots/desktop-bridge";
import { DownloadIcon, FolderOpenIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { useI18n } from "../../app/context";
import { cn } from "../../lib/cn";
import { control, popup } from "./controls";
import { downloadsShown, sizeText } from "./state";
import { Icon } from "../../components/ui/icon";

// The downloads, the person's and the bots', from the bar's button, its
// shortcut or the menu: each with how far it came, what can be done with
// it, and the list cleared of what is done. The app keeps the list between
// launches. The button is there only while it matters, as Chrome's is
// (`downloadsShown`): its place in the bar opens and closes smoothly, and
// the address beside it gives way.

export function DownloadsButton({
  downloads,
  unseen,
  command,
  open,
  onOpen,
}: {
  readonly downloads: ReadonlyArray<DesktopDownload>;
  /** A download began or ended since the person last had the list open: a dot says so. */
  readonly unseen: boolean;
  readonly command: (command: DesktopBrowserCommand) => void;
  readonly open: boolean;
  /** The list opens or closes, over the page. */
  readonly onOpen: (open: boolean) => void;
}) {
  const { t, locale } = useI18n();
  // The list still on screen as it closes, the pointer on the button, and the keys on it, as
  // the list gives them back as it closes: it stays for each.
  const [closing, setClosing] = useState(false);
  const [pointed, setPointed] = useState(false);
  const [focused, setFocused] = useState(false);
  const shown = downloadsShown(
    { downloads, downloadsUnseen: unseen },
    open || closing || pointed || focused,
  );
  // Every download the list shows is seen: as it opens, and as it closes, which takes in
  // one that ended while it was open.
  useEffect(() => {
    if (open) command({ _tag: "seeDownloads" });
  }, [open, command]);
  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        onOpen(next);
        if (!next) {
          setClosing(true);
          command({ _tag: "seeDownloads" });
        }
      }}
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
            className={cn(control, "relative")}
            aria-label={t("desktopBrowser.downloads")}
          >
            <Icon icon={DownloadIcon} />
            {unseen && (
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
          <Popover.Popup className={cn(popup, "w-80")}>
            <Popover.Title className="px-2.5 pt-1.5 pb-2 font-medium">
              {t("desktopBrowser.downloads")}
            </Popover.Title>
            {downloads.length === 0 ? (
              <p className="px-2.5 pb-2 text-muted-foreground">
                {t("desktopBrowser.downloads.empty")}
              </p>
            ) : (
              <ul className="flex max-h-80 flex-col overflow-y-auto">
                {downloads.map((download) => {
                  const size =
                    download.state === "progressing"
                      ? t("desktopBrowser.downloads.progress", {
                          received: sizeText(download.received, locale),
                          total: download.total > 0 ? sizeText(download.total, locale) : "…",
                        })
                      : download.state === "completed"
                        ? sizeText(download.total || download.received, locale)
                        : t(
                            download.state === "cancelled"
                              ? "desktopBrowser.downloads.cancelled"
                              : "desktopBrowser.downloads.interrupted",
                          );
                  const mine = download.by === "person";
                  return (
                    <li key={download.id} className="flex flex-col gap-1.5 rounded-md px-2.5 py-2">
                      <div className="flex items-center gap-2">
                        <span className="flex min-w-0 flex-1 flex-col leading-tight">
                          <span className="truncate">{download.name}</span>
                          <span className="truncate text-xs text-muted-foreground">
                            {t(
                              mine
                                ? "desktopBrowser.downloads.byYou"
                                : "desktopBrowser.downloads.byBot",
                              { size },
                            )}
                          </span>
                        </span>
                        {download.state === "progressing" ? (
                          <button
                            type="button"
                            className="pressable h-7 rounded-full px-2.5 text-xs hover:bg-muted"
                            onClick={() => command({ _tag: "cancelDownload", id: download.id })}
                          >
                            {t("desktopBrowser.downloads.stop")}
                          </button>
                        ) : (
                          download.inDownloads &&
                          download.state === "completed" && (
                            <>
                              <button
                                type="button"
                                className="pressable h-7 rounded-full px-2.5 text-xs hover:bg-muted"
                                onClick={() => command({ _tag: "openDownload", id: download.id })}
                              >
                                {t("desktopBrowser.downloads.open")}
                              </button>
                              <button
                                type="button"
                                className={cn(control, "size-7")}
                                aria-label={t("desktopBrowser.library.downloads.showIn", {
                                  name: download.name,
                                })}
                                title={t("desktopBrowser.downloads.show")}
                                onClick={() => command({ _tag: "showDownload", id: download.id })}
                              >
                                <Icon icon={FolderOpenIcon} />
                              </button>
                            </>
                          )
                        )}
                      </div>
                      {download.state === "progressing" && (
                        <Progress received={download.received} total={download.total} />
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {downloads.some((download) => download.state !== "progressing") && (
              <div className="flex justify-end border-t border-border px-1 pt-1.5">
                <button
                  type="button"
                  className="pressable h-7 rounded-full px-2.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
                  onClick={() => command({ _tag: "clearDownloads" })}
                >
                  {t("desktopBrowser.library.downloads.clear")}
                </button>
              </div>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** How far a download came; moving to and fro while the site gave no size. */
function Progress({ received, total }: { readonly received: number; readonly total: number }) {
  const known = total > 0;
  return (
    <span
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={known ? total : undefined}
      aria-valuenow={known ? received : undefined}
      className="relative h-1 overflow-hidden rounded-full bg-muted"
    >
      <span
        className={cn(
          "absolute inset-y-0 start-0 rounded-full bg-foreground transition-[width] duration-(--duration-state) ease-out",
          !known && "w-1/3 animate-pulse",
        )}
        style={known ? { width: `${Math.min(100, (received / total) * 100)}%` } : undefined}
      />
    </span>
  );
}
