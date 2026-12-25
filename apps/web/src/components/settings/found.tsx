// SPDX-License-Identifier: AGPL-3.0-or-later
import type { WebSettingId } from "@j3-bots/client-runtime/settings/web";
import { createContext, type ReactNode, use, useEffect, useRef } from "react";
import { cn } from "../../lib/cn";

/** The setting Settings was asked to show, which its row brings into view once it is there. */
export interface FoundSetting {
  readonly setting: WebSettingId;
  /** Answers what stops keeping the row in view, as it goes. */
  readonly show: (row: HTMLElement) => () => void;
  /** Listens for the person taking over, from when the setting is asked for; answers what stops it. */
  readonly watch: () => () => void;
}

/** A setting's control in its row, past the pieces a control hides from the keyboard. */
const CONTROL =
  '[data-setting-control] :is(input, select, textarea, button, [tabindex="0"]):not([aria-hidden="true"], [tabindex="-1"], :disabled)';

/** What says the person took over the page, whose scroll is theirs from then on. */
const TOOK_OVER = ["wheel", "touchstart", "pointerdown", "keydown"] as const;

/**
 * Brings `setting`'s row to the middle, or to the top one taller than the
 * page, and keeps it there while what is around it is still being read, until
 * the person takes over. The keyboard goes to it and it lights once, however
 * often the row mounts while its page stays open. A row that mounts once they
 * took over, as one that waited for the server, is left where it is.
 */
export const foundSetting = (setting: WebSettingId): FoundSetting => {
  let shown = false;
  let tookOver = false;
  let resized: ResizeObserver | null = null;
  const leave = () => {
    tookOver = true;
    resized?.disconnect();
  };
  return {
    setting,
    show: (row) => {
      const page = row.closest("[data-settings-pane]");
      const content = page?.firstElementChild ?? null;
      if (tookOver || page === null || content === null) return () => undefined;
      const bring = () =>
        row.scrollIntoView({ block: row.offsetHeight > page.clientHeight ? "start" : "center" });
      bring();
      if (!shown) {
        shown = true;
        const control = row.querySelector<HTMLElement>(CONTROL);
        if (control === null) row.tabIndex = -1;
        (control ?? row).focus({ preventScroll: true });
        // Taken away and laid out without it, so a row found again fills again.
        row.removeAttribute("data-found");
        void row.offsetWidth;
        row.setAttribute("data-found", "");
      }
      // Seen before the page is painted, so the row does not leave its place and come back.
      const observer = new ResizeObserver(bring);
      resized = observer;
      observer.observe(page);
      observer.observe(content);
      return () => observer.disconnect();
    },
    watch: () => {
      for (const type of TOOK_OVER) {
        window.addEventListener(type, leave, { capture: true, passive: true });
      }
      return () => {
        for (const type of TOOK_OVER) window.removeEventListener(type, leave, true);
      };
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
    if (found?.setting !== setting || row.current === null) return;
    return found.show(row.current);
  }, [found, setting]);
  return (
    <div ref={row} data-setting={setting} className={cn("scroll-my-4", className)}>
      {children}
    </div>
  );
}
