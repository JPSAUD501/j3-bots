// SPDX-License-Identifier: AGPL-3.0-or-later
import { ipcRenderer } from "electron";
import { PAGE_KEPT_CHANNEL } from "./pageSleepCalls.ts";

// Gives a tab's page its `sessionStorage` back as its tab, which slept, opens
// again (pageSleep.ts), before any script of the page reads it.
// Runs sandboxed, in the main frame of every tab, shared and private.

if (process.isMainFrame) {
  const kept: unknown = ipcRenderer.sendSync(PAGE_KEPT_CHANNEL);
  if (Array.isArray(kept)) {
    try {
      for (const item of kept) {
        if (!Array.isArray(item)) continue;
        const [key, value]: ReadonlyArray<unknown> = item;
        if (typeof key === "string" && typeof value === "string")
          window.sessionStorage.setItem(key, value);
      }
    } catch {
      // A page that may keep nothing, as one its own headers sandbox.
    }
  }
}
