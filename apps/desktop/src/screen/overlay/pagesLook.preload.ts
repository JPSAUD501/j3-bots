// SPDX-License-Identifier: AGPL-3.0-or-later
import { ipcRenderer } from "electron";
import type { PagesLook } from "./protocol.ts";
import { PAGES_LOOK_CHANNEL } from "./start.ts";

// Puts how the app's pages look on this device where the page reads it, before
// any of the page's own code runs: this process has a profile of its own, with
// none of what the main window's page keeps.

// The answer is this build's own main process's, never a page's.
const look = ipcRenderer.sendSync(PAGES_LOOK_CHANNEL) as PagesLook;
for (const [key, value] of Object.entries(look)) {
  if (value === null) localStorage.removeItem(key);
  else localStorage.setItem(key, value);
}
