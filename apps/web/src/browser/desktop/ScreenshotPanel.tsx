// SPDX-License-Identifier: AGPL-3.0-or-later
import { Popover } from "@base-ui/react/popover";
import type { BrowserTabRef } from "@j3-bots/contracts";
import type { DesktopBrowserCommand, ScreenshotArea } from "@j3-bots/desktop-bridge";
import { useId, useRef, useState } from "react";
import { useI18n } from "../../app/context";
import { Button } from "../../components/ui/button";
import { Segmented } from "../../components/ui/segmented";
import { cn } from "../../lib/cn";
import { popup } from "./controls";

// A picture of the page in front, from the menu or `Ctrl+Shift+S`: what the
// tab shows or the whole page, copied or saved. The panel lies over the page,
// so the picture is taken once it has closed, of the page itself.

export function ScreenshotPanel({
  tab,
  anchor,
  open,
  onOpen,
  command,
}: {
  readonly tab: BrowserTabRef;
  /** What the panel hangs under: the bar. */
  readonly anchor: Element;
  readonly open: boolean;
  /** The panel opens or closes, over the page. */
  readonly onOpen: (open: boolean) => void;
  readonly command: (command: DesktopBrowserCommand) => void;
}) {
  const { t } = useI18n();
  const areaId = useId();
  const [area, setArea] = useState<ScreenshotArea>("visible");
  // Where the picture goes, once the panel is gone from over the page.
  const going = useRef<"clipboard" | "file" | null>(null);
  const take = (to: "clipboard" | "file") => {
    going.current = to;
    onOpen(false);
  };
  return (
    <Popover.Root
      open={open}
      onOpenChange={onOpen}
      onOpenChangeComplete={(next) => {
        const to = going.current;
        going.current = null;
        if (!next && to !== null) command({ _tag: "screenshot", tab, area, to });
      }}
    >
      <Popover.Portal>
        <Popover.Positioner
          anchor={anchor}
          side="bottom"
          align="end"
          sideOffset={6}
          className="z-50"
        >
          <Popover.Popup className={cn(popup, "flex w-72 flex-col gap-3 p-3")}>
            <Popover.Title id={areaId} className="font-medium">
              {t("desktopBrowser.screenshot.title")}
            </Popover.Title>
            <Segmented
              value={area}
              onChange={setArea}
              labelledBy={areaId}
              options={[
                { value: "visible", label: t("desktopBrowser.screenshot.visible") },
                { value: "page", label: t("desktopBrowser.screenshot.page") },
              ]}
            />
            <div className="flex justify-end gap-2">
              <Button size="sm" onClick={() => take("file")}>
                {t("desktopBrowser.screenshot.save")}
              </Button>
              <Button size="sm" variant="primary" autoFocus onClick={() => take("clipboard")}>
                {t("desktopBrowser.screenshot.copy")}
              </Button>
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
