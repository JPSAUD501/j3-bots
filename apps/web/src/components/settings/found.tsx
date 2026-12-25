// SPDX-License-Identifier: AGPL-3.0-or-later
import type { WebSettingId } from "@j3-bots/client-runtime/settings/web";
import { createContext, type ReactNode, use, useEffect, useRef } from "react";

/** The setting Settings was asked to show, which its row brings into view once it is there. */
export interface FoundSetting {
  readonly setting: WebSettingId;
  readonly show: (row: HTMLElement) => void;
}

/** A setting's control in its row, past the pieces a control hides from the keyboard. */
const CONTROL =
  '[data-setting-control] :is(input, select, textarea, button, [tabindex="0"]):not([aria-hidden="true"], [tabindex="-1"], :disabled)';

/** Shows `setting` once, however often its row mounts while its page stays open. */
export const foundSetting = (setting: WebSettingId): FoundSetting => {
  let shown = false;
  return {
    setting,
    show: (row) => {
      if (shown) return;
      shown = true;
      row.scrollIntoView({ block: "center" });
      const control = row.querySelector<HTMLElement>(CONTROL);
      if (control === null) row.tabIndex = -1;
      (control ?? row).focus({ preventScroll: true });
      // Taken away and laid out without it, so a row found again fills again.
      row.removeAttribute("data-found");
      void row.offsetWidth;
      row.setAttribute("data-found", "");
    },
  };
};

export const Found = createContext<FoundSetting | null>(null);

/** Where a setting is on its page: what the search, or a link from elsewhere, brings into view. */
export function SettingAnchor({
  setting,
  className,
  children,
}: {
  readonly setting: WebSettingId;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const row = useRef<HTMLDivElement>(null);
  const found = use(Found);
  useEffect(() => {
    if (found?.setting === setting && row.current !== null) found.show(row.current);
  }, [found, setting]);
  return (
    <div ref={row} data-setting={setting} className={className}>
      {children}
    </div>
  );
}
