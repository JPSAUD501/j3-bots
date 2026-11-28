// SPDX-License-Identifier: AGPL-3.0-or-later
import { NO_PAGE_USE, tabFaces, tabLine } from "@j3-bots/client-runtime/presentation";
import type { BrowserTabRef } from "@j3-bots/contracts";
import type { ReactNode } from "react";
import { useBots } from "../../../app/context";
import { Faces } from "../../Faces";
import { QuietLine } from "../../QuietLine";
import { useWaitingBots } from "../../waiting";
import { useTabsNow } from "./onTabs";

/** Who is on the desktop browser's tabs, as its bar and strip show them. */
export interface BarPresence {
  /** The faces on the tab. */
  readonly faces: (tab: BrowserTabRef) => ReactNode;
  /** The line by its address: who is there and who is acting. */
  readonly line: (tab: BrowserTabRef) => ReactNode;
  /** The names of the bots on the tab, to find it by. */
  readonly names: (tab: BrowserTabRef) => ReadonlyArray<string>;
}

/** The faces on each tab and the line by its address, for the desktop browser's bar. */
export function useBarPresence(): BarPresence {
  const { tabs, now } = useTabsNow();
  const waitsForPerson = useWaitingBots();
  const bots = useBots();
  return {
    faces: (ref) => {
      const tab = tabs.get(ref);
      return tab === undefined ? null : <Faces faces={tabFaces(tab, waitsForPerson)} size={16} />;
    },
    line: (ref) => {
      const tab = tabs.get(ref);
      return tab === undefined || tab.onIt.length === 0 ? null : (
        <QuietLine line={tabLine(tab, NO_PAGE_USE, now)} className="min-w-0 shrink" />
      );
    },
    names: (ref) =>
      (tabs.get(ref)?.onIt ?? []).flatMap((botId) => bots.get(botId)?.profile.name ?? []),
  };
}
