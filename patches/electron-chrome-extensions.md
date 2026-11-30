# The patch of `electron-chrome-extensions` 4.10.0

`electron-chrome-extensions@4.10.0.patch` carries three changes to the library's built files, each to go once a release of the library carries it (decision 0129).

## Its API named `browser` too

Exactly the change of [electron-browser-shell#190](https://github.com/samuelmaddock/electron-browser-shell/pull/190) (issue #189), in the built preload: an extension that calls `browser.*`, as uBlock Origin Lite does, finds Chromium's own namespace unpatched otherwise, with no `permissions`, and its worker stops.

## A host hook before an extension's navigations

J3's own change, written to be offered upstream. Its pull request text follows.

> **Let the host refuse an address before an extension's navigation loads it**
>
> `chrome.tabs.update({ url })` has the library call the tab's `webContents.loadURL()` itself. `validateExtensionUrl` refuses only `chrome:` and `javascript:`, and the host has no say: `will-navigate` and `will-frame-navigate` are not emitted for `loadURL`, and `did-start-navigation` comes once the request is on its way, too late to keep it from being made. An extension can take a tab to `file:///…`, to `view-source:file:///…` or to the app's own scheme. Refusing at the session does not work either while an extension filters requests: with a `declarativeNetRequest` extension loaded, Electron's `protocol.handle("file", …)` is no longer reached, and a `session.webRequest` listener turns the extension's rules off (Electron 44).
>
> This adds an optional `isNavigationAllowed(url, extension)` to `ChromeExtensionImpl`. The library asks it, once the URL is resolved and validated, before it loads anything an extension names:
>
> - `chrome.tabs.update` with `url`, before `loadURL`;
> - `chrome.tabs.create` with `url`, before `createTab`;
> - `chrome.windows.create` with `url`, before `createWindow`, for each URL;
> - the action's popup, before the `PopupView` is made, since `chrome.action.setPopup` takes a whole URL.
>
> A refused URL throws `Cannot navigate to <url>`, so the call fails and no request starts. Without the hook, nothing changes. The popup now also throws for an extension the session does not have, as `activateContextMenu` already does.
>
> The change is in `ExtensionStore.checkNavigation`, the four call sites and the types (`impl.d.ts`, `store.d.ts`).

The library's preload turns any error from the main process into `undefined` for the extension's call, with the error in the extension's console, so a refused call answers nothing; that is the library's behaviour for every failed call, and this change leaves it as it is.

## Chrome's constants in `chrome.tabs`

J3's own change, written to be offered upstream. Its pull request text follows.

> **Give `chrome.tabs` Chrome's `TAB_ID_NONE` and `TAB_INDEX_NONE`**
>
> The library's `chrome.tabs` is Electron's with its calls added, and Electron's tabs API declares no constants (`shell/common/extensions/api/tabs.json`, Electron 44), so `chrome.tabs.TAB_ID_NONE` is `undefined` in an extension's pages and worker. `chrome.windows` already adds Chrome's `WINDOW_ID_NONE` and `WINDOW_ID_CURRENT`.
>
> An extension that names the constant in a rule breaks. uBlock Origin Lite, turning its filtering off for a site, writes a session rule for `tabIds: [chrome.tabs.TAB_ID_NONE]`; with `undefined` there the call throws, the site's mode is never kept, and its popup's switch for the site does nothing.
>
> This adds `TAB_ID_NONE: -1` and `TAB_INDEX_NONE: -1`, Chrome's values, to the `tabs` API the preload builds, as the `windows` one has its own.
>
> The change is in the built preload, `chrome-extension-api.preload.js`, and `src/renderer/index.ts` upstream.
