// SPDX-License-Identifier: AGPL-3.0-or-later
import type { DesktopBrowserState } from "@j3-bots/desktop-bridge";
import { GlobeIcon } from "lucide-react";
import { useI18n } from "../../app/context";
import { Button } from "../../components/ui/button";
import type { DesktopBrowserBridge } from "../../live/desktop";
import { livesInWindow } from "./state";

/**
 * In the conversation's header, in the desktop app: the globe that opens the
 * browser beside it, or closes it. While the browser lives in its own window
 * alone, the globe brings that window forward instead: the browser is there,
 * and a tab comes back beside the conversation from its strip or its menu.
 */
export function BrowserToggle({
  open,
  onToggle,
  bridge,
  state,
}: {
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly bridge: DesktopBrowserBridge;
  readonly state: DesktopBrowserState | null;
}) {
  const { t } = useI18n();
  const inWindow = !open && state !== null && livesInWindow(state);
  return (
    <Button
      variant="ghost-muted"
      size="icon"
      onClick={inWindow ? () => bridge.command({ _tag: "raiseWindow" }) : onToggle}
      aria-pressed={open}
      aria-label={t(
        open ? "desktopBrowser.close" : inWindow ? "desktopBrowser.raiseWindow" : "browser.open",
      )}
    >
      <GlobeIcon />
    </Button>
  );
}
