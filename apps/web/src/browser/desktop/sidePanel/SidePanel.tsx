// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ReadingListClient } from "@j3-bots/client-runtime";
import type { BrowserExtensionId } from "@j3-bots/contracts";
import type { DesktopBrowserCommand, DesktopBrowserTab } from "@j3-bots/desktop-bridge";
import { XIcon } from "lucide-react";
import { useId } from "react";
import { useI18n } from "../../../app/context";
import { Icon } from "../../../components/ui/icon";
import { Select } from "../../../components/ui/select";
import { SIDE_PANEL_NAMES, type SidePanelKind } from "./kinds";
import { ReaderPanel } from "./ReaderPanel";
import { ReadingListPanel } from "./ReadingListPanel";

// The side panel, as Chrome's: a column at the window's side, beside the
// page, which gives it the room. The page's view is placed in what is left,
// as the page area reports where it lies. One panel at a time, picked at its
// top from the ones there are, the extensions' among them.

/** An extension's side panel the picker offers, by the extension's name. */
interface ExtensionPanelChoice {
  readonly id: BrowserExtensionId;
  readonly name: string;
}

/** The picker's value for an extension's panel, apart from the browser's own panels. */
const extensionValue = (id: BrowserExtensionId) => `extension:${id}`;

interface SidePanelProps {
  readonly panel: SidePanelKind;
  /** Every panel there is here, `panel` among them. */
  readonly panels: ReadonlyArray<SidePanelKind>;
  /** The extensions' panels that may show on this tab: picked, one shows in place of this. */
  readonly extensionPanels: ReadonlyArray<ExtensionPanelChoice>;
  readonly onExtensionPanel: (id: BrowserExtensionId) => void;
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
  const { panels, extensionPanels } = props;
  return (
    <aside
      aria-label={t(SIDE_PANEL_NAMES[props.panel])}
      className="flex w-80 shrink-0 flex-col border-s border-border bg-surface"
    >
      <div className="flex h-11 shrink-0 items-center gap-2 ps-3 pe-1.5">
        {panels.length + extensionPanels.length > 1 ? (
          <>
            <label htmlFor={pickId} className="sr-only">
              {t("desktopBrowser.sidePanel.toggle")}
            </label>
            <Select
              id={pickId}
              className="min-w-0 flex-1"
              value={props.panel}
              onChange={(event) => {
                const { value } = event.target;
                const picked = panels.find((each) => each === value);
                if (picked !== undefined) props.onPanel(picked);
                const extension = extensionPanels.find((each) => extensionValue(each.id) === value);
                if (extension !== undefined) props.onExtensionPanel(extension.id);
              }}
            >
              {panels.map((each) => (
                <option key={each} value={each}>
                  {t(SIDE_PANEL_NAMES[each])}
                </option>
              ))}
              {extensionPanels.map((each) => (
                <option key={each.id} value={extensionValue(each.id)}>
                  {each.name}
                </option>
              ))}
            </Select>
          </>
        ) : (
          <h2 className="min-w-0 flex-1 truncate ps-1 font-semibold">
            {t(SIDE_PANEL_NAMES[props.panel])}
          </h2>
        )}
        <button
          type="button"
          aria-label={t("desktopBrowser.sidePanel.close")}
          title={t("desktopBrowser.sidePanel.close")}
          onClick={props.onClose}
          className="ink inline-flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-accent"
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
