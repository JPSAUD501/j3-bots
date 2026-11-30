# 0129: J3's browsers run extensions, and uBlock Origin Lite comes with them

**Status:** Accepted for 0.19. Amends [0110](0110-j3-bots-runs-its-own-browsers-and-the-engines-is-off.md): the server's browser starts in a profile of its own, thrown away when it closes, and a private tab runs no extension. Keeps [0112](0112-j3s-browsers-say-what-they-are.md) whole: nothing here changes what either browser says it is.

## Context

The owner asked for two things: that J3's browsers run Chrome extensions, and that uBlock Origin Lite, an ad blocker, comes installed. They asked for it to be done well.

Neither browser ran an extension. The desktop's is Electron, which loads a Manifest V3 extension but gives it only part of Chrome's API: no `chrome.permissions`, no toolbar, no popups, no `chrome.tabs` that knows the app's tabs. The server's is Chrome for Testing under Playwright, which launches it with `--disable-extensions`.

What was measured, on Electron 44.10.1 (Chromium 152.0.7977.169) and Chrome for Testing 158.0.8127.88, **Verified** unless marked:

- **Stock Electron** loads uBO Lite, and its service worker stops at its first call to `chrome.permissions`. It then blocks nothing.
- **With [`electron-chrome-extensions`](https://github.com/samuelmaddock/electron-browser-shell) 4.10.0** (MIT), which supplies `chrome.tabs`, `chrome.action`, `chrome.contextMenus`, `chrome.permissions` and more, and one line of its open pull request [#190](https://github.com/samuelmaddock/electron-browser-shell/pull/190) (it names its API `browser` as well as `chrome`, as Chrome does), uBO Lite runs whole: its default rulesets are on, its popup works, and the ad requests on two real sites went from 12 to 0 and from 4 to 0.
- **Electron does not enable an extension's static rulesets at load**, and never fires `runtime.onInstalled` (Electron [#55729](https://github.com/electron/electron/pull/55729), open). uBO Lite enables its own rulesets at run time, so it is not affected; an extension that relies on the manifest alone blocks nothing until that change lands.
- **With an extension loaded, Electron's `session.fetch` can fail** every request in that session with `net::ERR_FAILED` ([electron#54685](https://github.com/electron/electron/issues/54685)). The app fetched the image a person asks a bot about that way.
- **An extension needs Chromium's sandbox** in Electron: with `--no-sandbox` its service worker's preload does not run, and the extension fails.
- **Chrome for Testing** runs uBO Lite in a `launchPersistentContext` profile with `--load-extension`; its rulesets were on 1.4 to 1.9 s after launch, and the browser used no more memory on an ad-heavy page with it than without it. Branded Chrome has ignored `--load-extension` since version 137 (**Read**, Chrome's release notes).

## Decision

**Both of J3's browsers run Manifest V3 extensions, and uBlock Origin Lite comes with them, on, until the person turns it off. J3 Bots contributes nothing to Electron: the one change to a library is a patch of exactly an open pull request, and every defect above is avoided in J3's own code.**

### What comes with them

- **uBlock Origin Lite, pinned.** One version, by size and SHA-256 (`packages/browser/src/extensions/bundled.ts`), downloaded from its author's own GitHub release. The Chrome Web Store serves only an extension's newest version, so a pinned copy cannot come from it; the author's release of the same version holds the same files but for the store's signature folder and its `update_url` (checked for 2026.1124.1811 against the store's package, whose signatures verified).
- **Its id is the store's.** The store's public key is written into its manifest as `key`, the only change made to its files. Chromium takes the id from that key (**Read**, `ComputeExtensionID` in `extensions/common/extension.cc`), so what uBO Lite keeps is under the same id in both browsers and across an update.
- **The desktop carries it.** The build downloads and checks it, and the package carries it as a resource. The app's `NOTICE` names its licence, GPL-3.0, its source and the change.
- **The server downloads it** with its browser, on the browser's first start, into `browser/extensions/` in its home, checked the same way. Should it fail, the browser runs without it, and `j3-bots doctor` says so.

### The desktop

- **The library, patched.** `electron-chrome-extensions` 4.10.0 runs in the shared tabs' partition, with a `pnpm patch` of two changes: exactly PR #190, which names the PR, and a hook of J3's, `isNavigationAllowed`, which the library asks before it loads an address an extension names, to be offered upstream (`patches/electron-chrome-extensions.md`). Each part goes when a release carries its change.
- **Extensions load live.** They load as the app starts, and the person can turn one off and on, or load and remove one, while the app runs. The image a person asks a bot about is fetched through the tab's own page instead, by its debugger (`Network.loadNetworkResource` on the page's frame), with the page's cookies; that is how the page itself would fetch it, and it answers with an extension loaded, unloaded and loaded again. So nothing waits for a restart, and no fetch of the app's goes through `session.fetch` in that partition.
- **Only with the sandbox.** Started with `--no-sandbox`, as development does on a system that blocks Chromium's sandbox, the browser loads no extension, and the extensions page says why in plain words.
- **Only in shared tabs.** A private tab runs no extension: its partition has none loaded. The extensions menu says so on a private tab.
- **J3 draws everything.** The extensions' buttons, their badges and the extensions menu are in J3's toolbar; a popup opens under its button as a view of the app's, over the page; an extension's rows come at the end of the page's menu. The library tells the app what each button shows; the app never shows the library's own elements: the popup window the library makes for `chrome.action.openPopup()` is closed as it is made, and the app opens that popup under its button.
- **The person manages them** on the extensions page, from the browser's menu, the extensions menu or Settings → Browser: each one's name, what it can read and change in plain words, the APIs it asks for and those this browser lacks, a switch, whether it shows in the toolbar, and its options. A folder the person picks loads unpacked, as Chrome's developer mode does, unless its extension's id, read from the folder before it loads, is one already here; one that came with J3 is not removed, only turned off.
- **The policy admits loaded extensions, and holds against them.** A tab's frame may go to a `chrome-extension:` page only of an extension loaded now, so an extension's own pages, its options and its popup, open; one removed is refused again. The policy holds against an extension's own navigations too: the library asks J3 before it loads an address an extension names (`chrome.tabs.update`, `chrome.tabs.create`, `chrome.windows.create`, its popup), and one J3 refuses starts no request; each tab also stops any navigation to an address it may not show, and an extension may not bring a tab a bot is driving in front of the person.

### The server

- **A profile of its own, thrown away.** The browser starts with `launchPersistentContext`, since an extension runs only in a profile of the browser's own, in `<J3_HOME>/browser/profile`: emptied before each start and removed as it closes. Nothing is kept from one start to the next, as before, not even what a crash left, and the sign-ins written into it never sit in the system's temporary folder: they come from the jar.
- **Only the extensions that come with J3**, loaded with `--disable-extensions-except` and `--load-extension`, Playwright's `--disable-extensions` left out. In this release the server's browser always runs uBO Lite; the desktop's switch does not reach it. It is downloaded as the browser first starts, in 45 seconds at most; a download that fails is not tried again for an hour, and meanwhile the browser starts without it and `j3-bots doctor` says so.

### What "off" means

An extension is on or off for the whole browser of one computer: off, it is unloaded from the shared partition, and no tab runs it. Turning an extension off for one site is the extension's own feature where it has one, as uBO Lite's per-site filtering mode, set in its popup.

## Consequences

- **A new trust boundary.** An extension runs in every shared tab, the bots' among them, and can read and change what it has host access to. The library's preload is registered for every frame and worker of the shared partition and adds the `chrome.*` APIs Electron lacks to an extension's own pages and worker only. [Security: the desktop's browser](../architecture/security.md#the-desktops-browser) says what an extension can reach.
- **A GPL component in the release.** The desktop's packages carry uBO Lite, so its source is named in the `NOTICE`: the author's release at its tag and commit, and the commit of its code that release pins, with the date J3's one change to it was first made.
- **CI runs the desktop sandboxed.** The smoke's runner installs Chromium's setuid sandbox helper, so every desktop check now runs with the sandbox, as a packaged app does. The server's browser checks run on Playwright's Chrome for Testing, the build the server uses, since branded Chrome loads no extension from the command line.
- **Electron's API stays partial.** An extension that needs an API Electron and the library lack (bookmarks, history, downloads, `userScripts`, side panels) loads, and the extensions page names what it lacks. uBO Lite asks for `userScripts`, which only its custom filters use.
- **Not every extension blocks.** One whose network rules are only in its manifest blocks nothing in the desktop's browser until Electron #55729 lands.

## Rejected

- **A fork of Electron, or changes sent to it.** The owner's decision: no Electron contributions.
- **Loading extensions only at the app's start, with changes applied at a restart**, to keep clear of #54685. Fetching through the page avoids it and lets every change apply at once.
- **`electron-chrome-web-store`**, a library that installs from the store by presenting the app as Chrome. It changes the browser's identity, which 0112 rules out.
- **uBlock Origin, the Manifest V2 one.** Chrome no longer runs Manifest V2 extensions, and uBO Lite is the edition its author makes for Manifest V3.
- **Branded Chrome on the server.** It ignores `--load-extension`.
