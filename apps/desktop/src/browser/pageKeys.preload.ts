// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics globalTimers:off -- a page's preload, outside any Effect program, which waits for a key's event to pass the page's listeners.
import { browserShortcutOf } from "@j3-bots/desktop-bridge/shortcuts";
import { ipcRenderer } from "electron";
import { PAGE_KEYS_CHANNEL } from "./pageKeysCalls.ts";

// A tab's page hears the browser's shortcuts before the browser, as in
// Chrome: a site's own Ctrl+S or Ctrl+F is the site's when its script takes
// the key (pageKeys.ts). This tells the main process, from the page's main
// frame, that its document listens, and then of each key that is one of the
// browser's shortcuts whether the page took it: whether a listener of the
// page prevented it. It is told once the key's event has gone through every
// listener, the page's own added after this one included. Any other key is
// never told, so what the person types stays in the page.
// Runs sandboxed, in the main frame of every tab, shared and private.

const mac = process.platform === "darwin";

if (process.isMainFrame) {
  const listening = () => ipcRenderer.send(PAGE_KEYS_CHANNEL, { _tag: "listening" });
  listening();
  // A document shown again from the back-forward cache runs no preload again.
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) listening();
  });
  window.addEventListener(
    "keydown",
    (event) => {
      if (!event.isTrusted) return;
      const pressed = {
        key: event.key,
        code: event.code,
        ctrl: event.ctrlKey,
        meta: event.metaKey,
        shift: event.shiftKey,
        alt: event.altKey,
      };
      // Escape is a shortcut only while the tab loads, which the main process knows.
      if (browserShortcutOf(pressed, { mac, loading: true }) === null) return;
      setTimeout(() => {
        ipcRenderer.send(PAGE_KEYS_CHANNEL, {
          _tag: "key",
          taken: event.defaultPrevented,
          ...pressed,
        });
      });
    },
    // First of all the page's listeners, which stopping the event on its way cannot skip.
    { capture: true },
  );
}
