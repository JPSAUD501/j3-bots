// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics globalTimers:off -- a page's preload, outside any Effect program, which waits for a key's event to pass the page's listeners.
import { ipcRenderer } from "electron";
import { PAGE_KEYS_CHANNEL } from "./pageKeysCalls.ts";

// A tab's page hears the browser's shortcuts before the browser, as in
// Chrome: a site's own Ctrl+S or Ctrl+F is the site's when its script takes
// the key (pageKeys.ts). This tells the main process, from the page's main
// frame, that it listens, and then of each key that may be a shortcut
// whether the page took it: whether a listener of the page prevented it. It
// is told once the key's event has gone through every listener, the page's
// own added after this one included. A key with neither Ctrl, ⌘ nor Alt is
// told only if it is a function key or Escape, so what the person types
// stays in the page.
// Runs sandboxed, in the main frame of every tab, shared and private.

const FUNCTION_KEY = /^F\d{1,2}$/;

if (process.isMainFrame) {
  ipcRenderer.send(PAGE_KEYS_CHANNEL, { _tag: "listening" });
  window.addEventListener(
    "keydown",
    (event) => {
      const held = event.ctrlKey || event.metaKey || event.altKey;
      if (!event.isTrusted || !(held || FUNCTION_KEY.test(event.key) || event.key === "Escape"))
        return;
      setTimeout(() => {
        ipcRenderer.send(PAGE_KEYS_CHANNEL, {
          _tag: "key",
          taken: event.defaultPrevented,
          key: event.key,
          code: event.code,
          ctrl: event.ctrlKey,
          meta: event.metaKey,
          shift: event.shiftKey,
          alt: event.altKey,
        });
      });
    },
    // First of all the page's listeners, which stopping the event on its way cannot skip.
    { capture: true },
  );
}
