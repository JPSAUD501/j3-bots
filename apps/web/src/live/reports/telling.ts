// SPDX-License-Identifier: AGPL-3.0-or-later
import type { J3Client } from "@j3-bots/client-runtime";
import { tellReports } from "@j3-bots/client-runtime/telling";
import { onMoment } from "../../lib/moments";
import type { Desktop } from "../desktop";
import { held, holdReport } from "./held";

let told: J3Client | null = null;

/**
 * Tells `j3`'s server, for as long as the page is open, what this device
 * holds for it, the desktop app's own reports included, and how long the
 * person waited: for the app, for a conversation, for a bot to react and for
 * the network. Times end on what the person sees, as the speed bench's do
 * (scripts/speed-bench), and one the page was hidden through is no wait.
 * `desktop` is handed over, not imported: the bridge's schemas would split
 * the code the page's first load shares (docs/operations/performance.md).
 */
export const startTelling = (j3: J3Client, desktop: Desktop | null): void => {
  if (told !== null) return;
  told = j3;
  const telling = tellReports(j3, held, () => performance.now());
  desktop?.onReport((report) => {
    // How long the app took to start is no trouble: it takes no place among the held.
    if (!telling.timed(report)) holdReport(report);
  });

  // Pairing, or the sign-in of the bots on this computer, is not the app being slow.
  let started = j3.connection.get()._tag === "unpaired";
  j3.connection.subscribe(() => {
    if (j3.connection.get()._tag === "unpaired") started = true;
  });
  // Chromium keeps whether the page was ever out of sight before this ran.
  let hiddenAt = performance
    .getEntriesByType("visibility-state")
    .some((entry) => entry.name === "hidden")
    ? performance.now()
    : -1;
  document.addEventListener("visibilitychange", () => {
    hiddenAt = performance.now();
    if (document.visibilityState === "hidden") telling.left();
  });
  let pressed: { readonly key: string; readonly at: number } | null = null;
  document.addEventListener(
    "click",
    (event) => {
      const row =
        event.target instanceof Element ? event.target.closest("[data-roster-row]") : null;
      const key = row?.getAttribute("data-roster-row") ?? null;
      if (key !== null) pressed = { key, at: event.timeStamp };
    },
    { capture: true },
  );
  onMoment((moment) => {
    switch (moment._tag) {
      case "roster":
        if (!started && hiddenAt < 0) telling.took("start", moment.at, moment.cold);
        started = true;
        return;
      case "conversation":
        if (pressed?.key === moment.key && hiddenAt < pressed.at) {
          telling.took("open-conversation", moment.at - pressed.at, moment.cold);
        }
        pressed = null;
        return;
      case "sent":
        if (moment.target._tag === "conversation") telling.sent(moment.target.botId);
    }
  });
};
