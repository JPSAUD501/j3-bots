// SPDX-License-Identifier: AGPL-3.0-or-later
import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import type { DesktopBrowserCommand } from "@j3-bots/desktop-bridge";
import { EyeOffIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { useI18n } from "../../app/context";
import { Icon } from "../../components/ui/icon";
import { MenuItem } from "../../components/ui/menu";
import { cn } from "../../lib/cn";
import { popup } from "./controls";

// A private window's mark, where Chrome has its own: in the bar, before the
// menu. It says the window is private and how many private windows are open,
// and its menu closes them all, which forgets everything they kept
// (decision 0159).

export function PrivateWindows({
  count,
  command,
  onCover,
}: {
  /** How many private windows are open, this one among them. */
  readonly count: number;
  readonly command: (command: DesktopBrowserCommand) => void;
  /** The menu lies over the page, or no longer does. */
  readonly onCover: (what: string, covers: boolean) => void;
}) {
  const { plural } = useI18n();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    onCover("private", open);
    return () => onCover("private", false);
  }, [onCover, open]);
  return (
    <MenuPrimitive.Root open={open} onOpenChange={setOpen}>
      <MenuPrimitive.Trigger
        className="pressable-round inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-sm text-foreground outline-none hover:bg-muted focus-visible:outline-2 focus-visible:outline-accent"
        aria-label={plural("desktopBrowser.privateWindows.label", count)}
      >
        <Icon icon={EyeOffIcon} />
        <span aria-hidden>{plural("desktopBrowser.privateWindows", count)}</span>
      </MenuPrimitive.Trigger>
      <MenuPrimitive.Portal>
        <MenuPrimitive.Positioner side="bottom" align="end" sideOffset={6} className="z-50">
          <MenuPrimitive.Popup className={cn(popup, "min-w-60")}>
            <MenuItem onClick={() => command({ _tag: "closeWindows", kind: "private" })}>
              {plural("desktopBrowser.privateWindows.close", count)}
            </MenuItem>
          </MenuPrimitive.Popup>
        </MenuPrimitive.Positioner>
      </MenuPrimitive.Portal>
    </MenuPrimitive.Root>
  );
}
