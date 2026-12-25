// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  CONTROLS_ROW,
  type DesktopBrowserCommand,
  type DesktopBrowserTab,
} from "@j3-bots/desktop-bridge";
import type { ReactNode } from "react";
import { useUnderControls } from "../../live/windowControls";
import type { DesktopBrowserBridge } from "../../live/desktop";
import { Security, ShownAddress } from "./AddressBar";
import { TabSiteInfo } from "./permissions/SiteInfo";

// The bar of a window a page opened at a size of its own, as a site's
// sign-in: the site's info and its address, to read and not to change, as
// Chrome's, so whose page it is always shows. The window's controls share it.

export function PopupBar({
  bridge,
  tab,
  chip,
  trailing,
  command,
  onCover,
}: {
  readonly bridge: DesktopBrowserBridge;
  readonly tab: DesktopBrowserTab | null;
  /** What the site asks while it waits. */
  readonly chip: ReactNode;
  /** What the page has for the end of its address: a saved login, the pop-ups blocked. */
  readonly trailing: ReactNode;
  readonly command: (command: DesktopBrowserCommand) => void;
  readonly onCover: (what: string, covers: boolean) => void;
}) {
  useUnderControls(CONTROLS_ROW.webApp);
  const url = tab === null ? "" : (tab.pending ?? tab.url);
  return (
    <div
      className="window-row flex shrink-0 items-center gap-1.5 border-b border-border bg-sidebar text-sm text-foreground window-px-3"
      style={{ height: CONTROLS_ROW.webApp }}
    >
      {tab !== null && (
        <TabSiteInfo key={tab.ref} bridge={bridge} tab={tab} command={command} onCover={onCover} />
      )}
      {chip}
      {/* The room the address has, which "Not secure" leaves to it where it is little. */}
      <div className="@container flex min-w-0 flex-1 items-center gap-1.5">
        <Security tab={tab} led={tab !== null && tab.site !== null} />
        <span className="min-w-0 flex-1 truncate" title={url}>
          {url !== "" && <ShownAddress url={url} full={false} />}
        </span>
      </div>
      {trailing}
    </div>
  );
}
