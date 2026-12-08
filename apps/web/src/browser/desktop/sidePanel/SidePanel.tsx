// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ReadingListClient } from "@j3-bots/client-runtime";
import type { DesktopBrowserCommand, DesktopBrowserTab } from "@j3-bots/desktop-bridge";
import type { KeyWith } from "@j3-bots/i18n";
import { XIcon } from "lucide-react";
import { useId } from "react";
import { useI18n } from "../../../app/context";
import { Icon } from "../../../components/ui/icon";
import { Select } from "../../../components/ui/select";
import { ReaderPanel } from "./ReaderPanel";
import { ReadingListPanel } from "./ReadingListPanel";

// The side panel, as Chrome's: a column at the window's side, beside the
// page, which gives it the room. The page's view is placed in what is left,
// as the page area reports where it lies. One panel at a time, picked at its
// top from the ones there are.

/** What the side panel shows. */
export type SidePanelKind = "readingList" | "reader";

const NAMES: Record<SidePanelKind, KeyWith> = {
  readingList: "desktopBrowser.readingList.title",
  reader: "desktopBrowser.reader",
};

interface SidePanelProps {
  readonly panel: SidePanelKind;
  /** Every panel there is here, `panel` among them. */
  readonly panels: ReadonlyArray<SidePanelKind>;
  readonly tab: DesktopBrowserTab | null;
  readonly readingList: ReadingListClient;
  /** The page asked for the last time could not be added. */
  readonly addFailed: boolean;
  readonly onAdd: () => void;
  readonly onOpen: (url: string, inNewTab: boolean) => void;
  readonly onPanel: (panel: SidePanelKind) => void;
  readonly onClose: () => void;
  readonly command: (command: DesktopBrowserCommand) => void;
}

export function SidePanel(props: SidePanelProps) {
  const { t } = useI18n();
  const pickId = useId();
  const { panels } = props;
  return (
    <aside
      aria-label={t(NAMES[props.panel])}
      className="flex w-80 shrink-0 flex-col border-s border-border bg-surface"
    >
      <div className="flex h-11 shrink-0 items-center gap-2 ps-3 pe-1.5">
        {panels.length > 1 ? (
          <>
            <label htmlFor={pickId} className="sr-only">
              {t("desktopBrowser.sidePanel.toggle")}
            </label>
            <Select
              id={pickId}
              className="min-w-0 flex-1"
              value={props.panel}
              onChange={(event) => {
                const picked = panels.find((each) => each === event.target.value);
                if (picked !== undefined) props.onPanel(picked);
              }}
            >
              {panels.map((each) => (
                <option key={each} value={each}>
                  {t(NAMES[each])}
                </option>
              ))}
            </Select>
          </>
        ) : (
          <h2 className="min-w-0 flex-1 truncate ps-1 font-semibold">{t(NAMES[props.panel])}</h2>
        )}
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
      {props.panel === "reader" ? (
        <ReaderPanel tab={props.tab} command={props.command} />
      ) : (
        <ReadingListPanel
          client={props.readingList}
          tab={props.tab}
          addFailed={props.addFailed}
          onAdd={props.onAdd}
          onOpen={props.onOpen}
        />
      )}
    </aside>
  );
}
