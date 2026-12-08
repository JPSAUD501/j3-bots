// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserTabRef } from "@j3-bots/contracts";
import type {
  DesktopBrowserCommand,
  DesktopBrowserTab,
  OtherBrowser,
} from "@j3-bots/desktop-bridge";
import type { KeyWith } from "@j3-bots/i18n";
import { VideoOffIcon } from "lucide-react";
import type { Ref } from "react";
import { useI18n } from "../../app/context";
import { Button } from "../../components/ui/button";
import { Icon } from "../../components/ui/icon";
import { cn } from "../../lib/cn";
import type { DesktopBrowserBridge } from "../../live/desktop";
import { PageBubble } from "./PageBubble";

// Protected video this computer cannot play (decision 0177), as Chrome's
// page actions are: an icon at the end of the address while the tab's page
// failed to play it for this build's sake, and under it, on a click, one
// line and a button that opens the page in the person's own Chrome (or the
// browser found). The bubble closes on a click elsewhere or Escape.

const OPEN_IN: Readonly<Record<OtherBrowser, KeyWith>> = {
  chrome: "desktopBrowser.otherBrowser.chrome",
  edge: "desktopBrowser.otherBrowser.edge",
  default: "desktopBrowser.otherBrowser.default",
};

/** The icon at the end of the address: shown while the tab's page offers another browser. */
export function OtherBrowserIcon({
  open,
  anchor,
  onPress,
}: {
  readonly open: boolean;
  readonly anchor: Ref<HTMLButtonElement>;
  /** Pressed: by the keyboard (`keys`), whose bubble takes the keys, or the pointer. */
  readonly onPress: (keys: boolean) => void;
}) {
  const { t } = useI18n();
  const label = t("desktopBrowser.otherBrowser.icon");
  return (
    <button
      ref={anchor}
      type="button"
      className={cn(
        "ink inline-flex size-6 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none hover:bg-muted-strong hover:text-foreground focus-visible:outline-2 focus-visible:outline-accent",
        open && "bg-muted-strong text-foreground",
      )}
      aria-label={label}
      aria-expanded={open}
      title={label}
      onClick={(event) => onPress(event.detail === 0)}
    >
      <Icon icon={VideoOffIcon} size="sm" />
    </button>
  );
}

export function OtherBrowserBubble({
  bridge,
  tab,
  openOn,
  anchor,
  inPage,
  focus,
  command,
  onClose,
}: {
  readonly bridge: DesktopBrowserBridge;
  readonly tab: DesktopBrowserTab | null;
  /** The tab the bubble is open on, or `null`. */
  readonly openOn: BrowserTabRef | null;
  readonly anchor: HTMLElement | null;
  readonly inPage: boolean;
  /** Each new value has it take the keys, as a click or a key on the icon asks. */
  readonly focus: number | null;
  readonly command: (command: DesktopBrowserCommand) => void;
  readonly onClose: () => void;
}) {
  const { t } = useI18n();
  const browser = tab?.otherBrowser ?? null;
  const open = tab !== null && browser !== null && openOn === tab.ref;
  return (
    <PageBubble
      bridge={bridge}
      bubble="otherBrowser"
      open={open}
      place={{ at: "under", anchor, align: "end" }}
      focus={focus}
      inPage={inPage}
      label={t("desktopBrowser.otherBrowser.icon")}
      onLeave={onClose}
      onEscape={onClose}
      className="flex w-80 flex-col gap-3 p-4"
    >
      <p className="text-sm text-foreground">{t("desktopBrowser.otherBrowser.cannotPlay")}</p>
      {browser !== null && (
        <Button
          size="sm"
          className="self-end"
          onClick={() => {
            if (tab !== null) command({ _tag: "openElsewhere", tab: tab.ref });
            onClose();
          }}
        >
          {t(OPEN_IN[browser])}
        </Button>
      )}
    </PageBubble>
  );
}
