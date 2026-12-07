// SPDX-License-Identifier: AGPL-3.0-or-later
import { Popover } from "@base-ui/react/popover";
import { Slider } from "@base-ui/react/slider";
import type {
  DesktopBrowserCommand,
  DesktopBrowserTab,
  MediaPosition,
  TabMedia,
} from "@j3-bots/desktop-bridge";
import {
  AudioLinesIcon,
  PauseIcon,
  PictureInPicture2Icon,
  PlayIcon,
  Volume2Icon,
  VolumeXIcon,
} from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
import { useI18n } from "../../app/context";
import { cn } from "../../lib/cn";
import { control, popup } from "./controls";
import { SiteTile } from "./SiteTile";
import { Icon } from "../../components/ui/icon";

// The audio and video of every tab, from one button of the bar, as Chrome's
// media controls: the button is there while some tab has played some, and
// lists each such tab with what the page says plays, its artwork, its play or
// pause, its picture in picture when it has a video, its sound, and, for one
// with an end, where it is, which dragging moves. A tab's name goes to it.
// While the list is open, every tab's media is read again each second, so a
// page that moves on by itself is followed.

/** How often the open list reads the media again, and how often it redraws where each is. */
const READ_MS = 1_000;
const TICK_MS = 250;

/** Where `position` is at `now`, moving on as it plays. */
const timeAt = (position: MediaPosition, now: number) =>
  Math.min(
    position.duration,
    position.time + (Math.max(0, now - position.at) / 1_000) * position.rate,
  );

/** `seconds` as a player writes it: 4:05, or 1:02:05 past an hour. */
const clock = (seconds: number) => {
  const whole = Math.floor(seconds);
  const hours = Math.floor(whole / 3_600);
  const minutes = Math.floor((whole % 3_600) / 60);
  const rest = String(whole % 60).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}` : `${minutes}:${rest}`;
};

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
  const [now, setNow] = useState(() => Date.now());
  const playing = tabs.flatMap((tab) => (tab.media === null ? [] : [{ tab, media: tab.media }]));
  const shown = playing.length > 0;
  // With the last of them gone, the list has nothing left to show.
  if (open && !shown) setOpen(false);
  useEffect(() => {
    onCover("media", open);
    return () => onCover("media", false);
  }, [onCover, open]);
  const readMedia = useEffectEvent(() => command({ _tag: "readMedia" }));
  useEffect(() => {
    if (!open) return;
    readMedia();
    const reads = setInterval(readMedia, READ_MS);
    const ticks = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => {
      clearInterval(reads);
      clearInterval(ticks);
    };
  }, [open]);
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
                <li key={tab.ref} className="flex flex-col gap-1 rounded-md px-1 py-1.5">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      className="pressable flex min-w-0 flex-1 items-center gap-2.5 rounded-md p-1 text-start hover:bg-muted"
                      onClick={() => {
                        command({ _tag: "show", tab: tab.ref });
                        setOpen(false);
                      }}
                    >
                      <Artwork tab={tab} media={media} />
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate">{media.title || tab.title || tab.url}</span>
                        <span className="truncate text-xs text-muted-foreground">
                          {media.artist || hostOf(tab.url)}
                        </span>
                      </span>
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
                        tab.muted
                          ? "desktopBrowser.tabStrip.unmute"
                          : "desktopBrowser.tabStrip.mute",
                      )}
                      onClick={() => command({ _tag: "mute", tab: tab.ref, muted: !tab.muted })}
                    >
                      {tab.muted ? <Icon icon={VolumeXIcon} /> : <Icon icon={Volume2Icon} />}
                    </button>
                  </div>
                  {media.position !== null && (
                    <SeekBar
                      position={media.position}
                      now={now}
                      onSeek={(time) => command({ _tag: "mediaSeek", tab: tab.ref, time })}
                    />
                  )}
                </li>
              ))}
            </ul>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** The site's name for a tab with nothing else to say what plays. */
const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

/** What plays, as the page pictures it, or else its site's icon. */
function Artwork({ tab, media }: { readonly tab: DesktopBrowserTab; readonly media: TabMedia }) {
  return media.artwork === null ? (
    <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-muted">
      <SiteTile url={tab.url} title={tab.title} icon={tab.icon} className="size-5" />
    </span>
  ) : (
    <img
      src={media.artwork}
      alt=""
      draggable={false}
      className="size-10 shrink-0 rounded-md object-cover"
    />
  );
}

/**
 * Where what plays is, with the time gone and its length, as Chrome's media
 * controls draw it: dragged or moved with the keys, it moves there when let go.
 */
function SeekBar({
  position,
  now,
  onSeek,
}: {
  readonly position: MediaPosition;
  readonly now: number;
  readonly onSeek: (time: number) => void;
}) {
  const { t } = useI18n();
  // Where the person holds it, while they drag: the page's own time waits until they let go.
  const [held, setHeld] = useState<number | null>(null);
  const time = held ?? timeAt(position, now);
  return (
    <div className="flex items-center gap-2 px-1 text-xs text-muted-foreground tabular-nums">
      <span className="min-w-9 text-end">{clock(time)}</span>
      <Slider.Root
        className="flex-1"
        min={0}
        max={position.duration}
        step={1}
        largeStep={10}
        value={time}
        onValueChange={(value) => setHeld(value)}
        onValueCommitted={(value) => {
          setHeld(null);
          onSeek(value);
        }}
      >
        <Slider.Control className="flex h-4 touch-none items-center">
          <Slider.Track className="h-1 w-full rounded-pill bg-control-off">
            <Slider.Indicator className="rounded-pill bg-control-on" />
            <Slider.Thumb
              getAriaLabel={() => t("desktopBrowser.media.position")}
              getAriaValueText={(_formatted, value) =>
                t("desktopBrowser.media.at", {
                  time: clock(value),
                  duration: clock(position.duration),
                })
              }
              className="size-3 rounded-pill bg-control-thumb shadow-thumb outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            />
          </Slider.Track>
        </Slider.Control>
      </Slider.Root>
      <span className="min-w-9">{clock(position.duration)}</span>
    </div>
  );
}
