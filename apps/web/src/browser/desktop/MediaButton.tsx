// SPDX-License-Identifier: AGPL-3.0-or-later
import { Popover } from "@base-ui/react/popover";
import type { DesktopBrowserCommand, DesktopBrowserTab } from "@j3-bots/desktop-bridge";
import { AudioLinesIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { useI18n } from "../../app/context";
import { Icon } from "../../components/ui/icon";
import { cn } from "../../lib/cn";
import { deferred } from "../../lib/deferred";
import { control } from "./controls";

// The audio and video of every tab, from one button of the bar, as Chrome's
// media controls: the button is there while some tab has played some, and
// opens the list of them (`MediaList`), whose code comes the first time it
// opens.

const MediaList = deferred(
  () => import("./MediaList").then((module) => module.MediaList),
  (props) => props.open,
).Component;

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
      <MediaList playing={playing} command={command} open={open} onClose={() => setOpen(false)} />
    </Popover.Root>
  );
}
