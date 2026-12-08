# 0178: J3 runs its own extensions runtime

**Status:** Accepted for 0.26. Amends [0129](0129-j3s-browsers-run-extensions-and-ublock-origin-lite-comes-with-them.md): the desktop's browser no longer runs `electron-chrome-extensions`.

## Context

Electron loads a Manifest V3 extension but gives it only part of Chrome's API. Since 0.19 the desktop filled the rest with [`electron-chrome-extensions`](https://github.com/samuelmaddock/electron-browser-shell) 4.10.0 (MIT), under a `pnpm patch` of its built files that carried three changes: its API named `browser` too, a hook of J3's that refuses an address before an extension's navigation loads it, and Chrome's `TAB_ID_NONE` and `TAB_INDEX_NONE`. Running it cost more than the patch:

- **Its model of the browser was not J3's.** The library knew a tab only once the app told it one, and the active tab only as the app said the person was looking at it. It had no windows of J3's, no pinned tabs or groups, and no notion of a tab a bot drives. Its `chrome.action.openPopup()` made a window of its own, which the app closed as it was made.
- **A failed call answered nothing.** The library's preload turned every error from the main process into `undefined`, where Chrome rejects the promise or sets `runtime.lastError`. An extension could not tell a refused navigation from a done one.
- **Its packaging bent the build.** It registered the `crx:` scheme only before the app was ready, which would have replaced the app's own list, so the app imported it after. Its preload was a file it found beside its own package, so the build left it out of the bundle and copied it, with two dependencies, into `dist/node_modules/`.
- **Each new API meant a patch to someone else's built files.** `sidePanel`, `tabGroups`, `bookmarks`, `history`, `downloads`, `browsingData`, `commands` with real shortcuts and site access were all missing, and the library implements none of them.

## Decision

**The desktop implements the `chrome.*` APIs Electron lacks itself, in `apps/desktop/src/browser/extensionApi/`, over J3's own tabs, windows and menus. `electron-chrome-extensions` and its patch are gone.**

- **One preload, one channel.** A preload of the shared partition, for frames and service workers alike, gives an extension's own pages and worker the APIs, and adds nothing to a website's frame or a content script. Each call goes to the main process on one channel. The main process knows the caller from the frame or worker that sent it, never from what the call says. It checks the permission the manifest or a grant gives, and decodes the arguments with a schema before anything runs.
- **As Chrome answers.** A call answers a promise, or calls its callback with `runtime.lastError` set, and fails with Chrome's own messages. An address J3's pages may not go to fails the call with `Cannot navigate to <url>.` before anything loads.
- **J3's model.** A tab's id is its page's, and a window's is J3's. The active tab is the one in front of the person in each window. A private tab is never seen. An extension cannot bring a tab a bot drives in front of the person. Events are told from the browser's own changes: tabs made, moved, attached, detached, activated, updated and removed, and windows made, focused, resized and closed.
- **What it carries.** `tabs` and `windows`, `tabGroups` on the strip's own groups, `sidePanel` beside the tab, `action` and `browserAction` with the toolbar's buttons and popups, `contextMenus` in the page's menu, `permissions`, `cookies`, `notifications`, `webNavigation`, native messaging, `runtime.openOptionsPage` and `commands.getAll`, with `browser` as `chrome` and Chrome's tab and window constants. What Electron implements itself, such as `runtime` messaging and `storage`, stays Electron's.
- **The person's gesture travels with the call.** Chrome lets some calls run only in answer to the person, as `sidePanel.open`. Each call carries whether it was made while the extension handled an event of the person's (a press of its button, a row of its menu) or while its page had their activation from a press or key of theirs (Chromium's activation alone is not enough: Electron notifies a frame of one each time the app loads a page in it), and the main process refuses such a call without it, with Chrome's message.
- **Native messaging as Chrome does it.** A host is found where Chrome looks, in its order, the person's before the machine's (**Read** in Chromium `c80493afbd9b`, `launch_context_posix.cc` and `launch_context_win.cc`): on Linux and macOS in Chrome's folders and then the app's own, and on Windows in the registry, under `HKCU` and then `HKLM`, each in its 32-bit view before its 64-bit one. A Windows host starts through `cmd.exe`, as Chrome starts one by default. Only an extension the host's `allowed_origins` names may start it. Messages are Chrome's framing, at most 1 MB from the host and 64 MiB to it.
- **Plain Electron.** It needs only Electron's public API: a session's preload scripts, IPC from frames and service workers, `WebContents` and `WebFrameMain` events. It needs no fuse and no `ELECTRON_RUN_AS_NODE`. That it runs as well on castlabs' Electron for Content Security is **Assumed**: that build keeps Electron's API.

## Costs

- **J3 keeps the API in step with Chrome.** A call Chrome adds or changes is J3's to follow; the library's upstream no longer does any of it. An API neither Electron nor the runtime has stays absent, and an extension that needs it says so on the extensions page.
- **More code of J3's own.** About 3,900 lines replace a dependency and a patch.

## Rejected

- **Keeping the library, patched.** Every new API above would have been a larger patch to its built files, and its model of tabs and windows would still not be J3's.
- **Forking the library.** A fork keeps its model and its packaging, and still has to be rebased on an upstream J3 does not steer.
