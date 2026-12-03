// SPDX-License-Identifier: AGPL-3.0-or-later
import { Popover } from "@base-ui/react/popover";
import type { DesktopBrowserCommand, DesktopBrowserTab } from "@j3-bots/desktop-bridge";
import {
  AudioLinesIcon,
  PauseIcon,
  PictureInPicture2Icon,
  PlayIcon,
  Volume2Icon,
  VolumeXIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useI18n } from "../../app/context";
import { cn } from "../../lib/cn";
import { control, popup } from "./controls";
import { SiteTile } from "./SiteTile";
import { Icon } from "../../components/ui/icon";

// The audio and video of every tab, from one button of the bar, as Chrome's
// media controls: the button is there while some tab has played some, and
// lists each such tab with its play or pause, its picture in picture when it
// has a video, and its sound. A tab's name goes to it.

const action =
  "pressable-round inline-flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground";

export function MediaButton({
  tabs,
  command,
  onCover,
}: {
  readonly tabs: ReadonlyArray<DesktopBrowserTab>;
  readonly command: (command: DesktopBrowserCommand) => void;
  /** The list lies over the page, or no longer does. */
  readonly onCover: (what: string, covers: boolean) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const playing = tabs.flatMap((tab) => (tab.media === null ? [] : [{ tab, media: tab.media }]));
  const shown = playing.length > 0;
  // With the last of them gone, the list has nothing left to show.
  if (open && !shown) setOpen(false);
  useEffect(() => {
    onCover("media", open);
    return () => onCover("media", false);
  }, [onCover, open]);
  if (!shown) return null;
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger className={cn(control, "relative")} aria-label={t("desktopBrowser.media")}>
        <Icon icon={AudioLinesIcon} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="end" sideOffset={6} className="z-50">
          <Popover.Popup className={cn(popup, "w-80")}>
            <Popover.Title className="px-2.5 pt-1.5 pb-2 font-medium">
              {t("desktopBrowser.media")}
            </Popover.Title>
            <ul className="flex max-h-80 flex-col overflow-y-auto">
              {playing.map(({ tab, media }) => (
                <li key={tab.ref} className="flex items-center gap-1 rounded-md ps-1 pe-1.5 py-1">
                  <button
                    type="button"
                    className="pressable flex min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 py-1 text-start hover:bg-muted"
                    onClick={() => {
                      command({ _tag: "show", tab: tab.ref });
                      setOpen(false);
                    }}
                  >
                    <SiteTile url={tab.url} title={tab.title} icon={tab.icon} className="size-4" />
                    <span className="truncate">{tab.title || tab.url}</span>
                  </button>
                  <button
                    type="button"
                    className={action}
                    aria-label={t(
                      media.playing ? "desktopBrowser.media.pause" : "desktopBrowser.media.play",
                    )}
                    onClick={() =>
                      command({
                        _tag: "media",
                        tab: tab.ref,
                        action: media.playing ? "pause" : "play",
                      })
                    }
                  >
                    {media.playing ? <Icon icon={PauseIcon} /> : <Icon icon={PlayIcon} />}
                  </button>
                  {media.video && (
                    <button
                      type="button"
                      className={action}
                      aria-label={t("desktopBrowser.media.pictureInPicture")}
                      onClick={() =>
                        command({ _tag: "media", tab: tab.ref, action: "pictureInPicture" })
                      }
                    >
                      <Icon icon={PictureInPicture2Icon} />
                    </button>
                  )}
                  <button
                    type="button"
                    className={action}
                    aria-label={t(
                      tab.muted ? "desktopBrowser.tabStrip.unmute" : "desktopBrowser.tabStrip.mute",
                    )}
                    onClick={() => command({ _tag: "mute", tab: tab.ref, muted: !tab.muted })}
                  >
                    {tab.muted ? <Icon icon={VolumeXIcon} /> : <Icon icon={Volume2Icon} />}
                  </button>
                </li>
              ))}
            </ul>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
