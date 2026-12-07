# 0175: A site installed as an app is kept on the device, and its window is shared with the bots

**Status:** Accepted for 0.26. Builds on [0142](0142-the-desktops-browser-has-windows-each-with-its-own-tabs.md), whose windows an app's window is one of, and on [0110](0110-j3-bots-runs-its-own-browsers-and-the-engines-is-off.md), whose shared tabs it keeps. Parallel pull requests may take this number too; whichever merges second renumbers.

## Context

Chrome installs a site that offers a web app manifest as an app: an icon in the address bar and **Install page as app…** in Cast, save and share ask for its name, and the app then opens in a window of its own, with no tab strip, a title bar in the app's theme color, and a shortcut in the system that opens it.

In J3 Bots the desktop's browser is shared: every tab of the person's is one the bots can see and use ([0110](0110-j3-bots-runs-its-own-browsers-and-the-engines-is-off.md)). Its windows are J3's own, each with its tabs, restored after a restart ([0142](0142-the-desktops-browser-has-windows-each-with-its-own-tabs.md)). An installed app has to fit those: where it is kept, what its window is to the bots, and what the system knows of it.

What each system offers:

- **Linux.** A desktop entry in the user's applications folder is listed by the desktop as an app, with the icon it names (the freedesktop Desktop Entry specification).
- **Windows.** A shortcut in the Start menu's Programs folder is listed as an app; one with an AppUserModelID of its own, which the app's window carries too, has a taskbar button apart from J3 Browser's (Electron's `shell.writeShortcutLink` and `BrowserWindow.setAppDetails`; **Assumed**: not run on Windows here).
- **macOS.** An app is a bundle. Chrome builds a small signed bundle per installed app, an app shim, that talks to Chrome over a Mach port. Electron offers nothing of the kind: J3 would have to build, sign and notarize a bundle per app on the person's Mac, with a launcher of its own (**Assumed** from what Chrome installs on a Mac; not read in its source here).

## Decision

**An installed app is kept on the device, in the app's data folder, not with the person's account on the server. Its window is one of the person's browser windows, holding one shared tab the bots can see and use like any other. Closing it closes its tab. Linux and Windows get a shortcut in the system; macOS does not, and the app is reached from the Apps page and the Dock's menu.**

- **Installable.** A page is offered as an app as Chrome decides it: a manifest Chromium read for it (`Page.getAppManifest`) with no critical error, a name, an icon of at least 144 pixels a side (or one for any size, or an SVG), a secure origin, and a start address on the page's origin and in the manifest's scope. A private tab's page never is.
- **Kept on the device.** The apps are in `browser-apps.json`, with each one's icon in `browser-apps/<id>/`, at most 100. An app's id is made from its manifest's id, so the same site installed twice is the same app. The system's shortcut points at this install of J3 Bots, and another device has none.
- **Its window.** It holds the one tab it opens on. A tab its page opens, or one asked for in it, goes to the browser window used last, as in Chrome. It is not restored after a restart, and is not in the session's list of windows: the app opens again from its shortcut, the Apps page or the Dock. Where its window was is kept per app.
- **The bots.** The app's tab is a shared tab, in the shared partition with the person's sign-ins, listed to the bots with the rest. A bot may use it, and its pointer and name show in it as in any tab. **Open in J3 Browser** moves the tab to a browser window, as Chrome's does.
- **The system's shortcut.** Linux gets a desktop entry and Windows a Start menu shortcut, each starting J3 Bots with `--browser-app=<id>`, which the running app takes (`second-instance`) or the app starts with. Uninstalling removes it. macOS gets none.

## Costs

- **No app on another device.** Installing a site on one computer does not install it on the others, as Chrome does with sync.
- **No Mac shortcut.** On macOS an installed app opens only while J3 Bots runs, from the Apps page or the Dock's menu, and is not in Launchpad or the Applications folder.
- **The bots can use an app's window.** A site the person keeps open as an app is as open to the bots as a tab.
- **Closed means gone.** Closing an app's window closes its page, unlike a browser window, whose tabs stay for the bots.

## Rejected

- **Kept with the person's account on the server.** The shortcut names a program on one computer; syncing apps would bring a list whose shortcuts do not exist on the other devices, or write shortcuts to them unasked.
- **An app's window kept from the bots.** Its tab would need a partition or a list of its own, so the site's sign-in would differ from the browser's, which neither Chrome nor the person expects; and a bot would lose a page the person had open, for no reason the person gave.
- **An app's window restored with the rest.** A window of one tab that the person closes to close the app comes back after a restart, which Chrome does not do, and a shortcut already opens it.
- **App shims on macOS.** A bundle per app, built, signed and notarized on the person's Mac, with a launcher of J3's own: a second program to keep, for a shortcut.
