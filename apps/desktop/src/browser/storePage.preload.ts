// SPDX-License-Identifier: AGPL-3.0-or-later
import { contextBridge, ipcRenderer } from "electron";
import { STORE_ORIGIN, STORE_PAGE_CHANNEL, STORE_PAGE_CALLS } from "./storePageCalls.ts";

// The Chrome Web Store's page in a shared tab (decision 0129): its install
// button asks the browser through `chrome.webstorePrivate`, Chrome's private
// interface for that one site. This gives the page's main frame, and only
// the store's, those calls by Chrome's names, each passed as it is to the
// main process, which decodes it and answers it with J3's own installer.
// Nothing else of the page is touched: what it says of the browser is
// Google's. Runs sandboxed, in every frame of the shared tabs.

if (process.isMainFrame && location.origin === STORE_ORIGIN) {
  const calls = Object.fromEntries(
    STORE_PAGE_CALLS.map((name) => [
      name,
      // Chrome's calls take a callback last, and the store's page passes one or awaits.
      (...given: Array<unknown>) => {
        const last = given.at(-1);
        const callback = typeof last === "function" ? last : undefined;
        const args = callback === undefined ? given : given.slice(0, -1);
        const answer: Promise<unknown> = ipcRenderer.invoke(STORE_PAGE_CHANNEL, name, args);
        return answer.then((value) => {
          callback?.(value);
          return value;
        });
      },
    ]),
  );
  contextBridge.executeInMainWorld({
    func: (api: Record<string, unknown>) => {
      const chrome: Record<string, unknown> = Reflect.get(globalThis, "chrome") ?? {};
      Reflect.set(globalThis, "chrome", chrome);
      chrome["webstorePrivate"] = {
        ...api,
        // The answers' names, as Chrome's interface gives them to the page.
        Result: { SUCCESS: "success", USER_CANCELLED: "user_cancelled" },
        ExtensionInstallStatus: {
          INSTALLABLE: "installable",
          ENABLED: "enabled",
          DISABLED: "disabled",
          BLACKLISTED: "blacklisted",
        },
        WebGlStatus: { WEBGL_ALLOWED: "webgl_allowed", WEBGL_BLOCKED: "webgl_blocked" },
      };
    },
    args: [calls],
  });
}
