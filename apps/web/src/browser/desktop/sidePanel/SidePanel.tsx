// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ReadingListClient } from "@j3-bots/client-runtime";
import type { DesktopBrowserTab } from "@j3-bots/desktop-bridge";
import { XIcon } from "lucide-react";
import { useI18n } from "../../../app/context";
import { Icon } from "../../../components/ui/icon";
import { ReadingListPanel } from "./ReadingListPanel";

// The side panel, as Chrome's: a column at the window's side, beside the
// page, which gives it the room. The page's view is placed in what is left,
// as the page area reports where it lies. One panel at a time.

/** What the side panel shows. */
export type SidePanelKind = "readingList";

interface SidePanelProps {
  readonly panel: SidePanelKind;
  readonly tab: DesktopBrowserTab | null;
  readonly readingList: ReadingListClient;
  /** The page asked for the last time could not be added. */
  readonly addFailed: boolean;
  readonly onAdd: () => void;
  readonly onOpen: (url: string, inNewTab: boolean) => void;
  readonly onClose: () => void;
}

export function SidePanel(props: SidePanelProps) {
  const { t } = useI18n();
  return (
    <aside
      aria-label={t("desktopBrowser.readingList.title")}
      className="flex w-80 shrink-0 flex-col border-s border-border bg-surface"
    >
      <div className="flex h-11 shrink-0 items-center gap-2 ps-4 pe-1.5">
        <h2 className="min-w-0 flex-1 truncate font-semibold">
          {t("desktopBrowser.readingList.title")}
        </h2>
        <button
          type="button"
          aria-label={t("desktopBrowser.sidePanel.close")}
          title={t("desktopBrowser.sidePanel.close")}
          onClick={props.onClose}
          className="pressable-round inline-flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-accent"
        >
          <Icon icon={XIcon} />
        </button>
      </div>
      <ReadingListPanel
        client={props.readingList}
        tab={props.tab}
        addFailed={props.addFailed}
        onAdd={props.onAdd}
        onOpen={props.onOpen}
      />
    </aside>
  );
}
