# 0169: Private browsing is a window, as in Chrome

**Status:** Accepted for 0.26. Amends [0110](0110-j3-bots-runs-its-own-browsers-and-the-engines-is-off.md): private browsing moves from a tab to windows of their own, which share one partition. Amends [0142](0142-the-desktops-browser-has-windows-each-with-its-own-tabs.md): a window is shared or private, and a tab stays in windows of its kind. Amends [0129](0129-j3s-browsers-run-extensions-and-ublock-origin-lite-comes-with-them.md): no extension can be allowed in a private window.

## Context

Since 0.16 the desktop's browser had private tabs: `Ctrl+Shift+N` opened a tab, beside the shared ones in any window, in an in-memory partition of its own, marked with a crossed-out eye. A tab a site opened from it shared its partition; each private tab opened from the bar or the menu started a new one.

Someone who knows Chrome expects `Ctrl+Shift+N` to open an Incognito window: a dark window whose tabs all share one throwaway set of sign-ins, which stays until the last such window closes. A private tab mixed into a shared window looked like the bots' tabs around it, its mark the only difference, and two private tabs could not share a sign-in.

## Decision

**Private browsing is a window. `Ctrl+Shift+N` opens a private window, drawn dark in the stock theme, and every private window's tabs share one in-memory partition, forgotten when the last of them closes. There are no private tabs in a shared window.**

- **Two kinds of window.** A window is `shared` or `private` (`BrowserWindowKind`). A tab is of its window's kind from its opening to its close: a link or a pop-up opens in its opener's window, a new tab in the window it was asked from, and a tab dragged or moved goes only to a window of its kind; torn off, it takes a window of its kind along.
- **One partition for all of them.** The first private tab makes a partition with a name never used before; every private tab after it, in any private window, opens in it, so a site signed in to in one private window is signed in in the others. When the last private tab closes, its data is cleared, and the next private window starts in a new one. Its site settings live in that partition too, until then.
- **Closed means gone.** Closing a private window closes its tabs, where a shared window keeps its tabs for the bots. Closed private tabs can be reopened, from a private window, only while one is open; the last private window closing forgets them. None is kept for a restart. Closing the last of them while one of their downloads still comes in asks first, as Chrome does: Cancel download, or Continue downloading, which keeps the window and the download.
- **It looks private.** A private window is drawn in the stock theme's dark appearance whatever theme the person picked (`giveStockDark`), its window's background dark from the first paint, so it never passes for one of their windows. Its bar has a mark before the menu: a crossed-out eye and "Private", with how many private windows are open beside it, whose menu closes them all. Its new tab says, in two sentences, what it forgets and what the sites and the network still see, and lists no site.
- **Bots never see one.** A private window's tabs are never reported to the server, in the hello or after, and the desktop refuses a private tab the server asks for; it no longer says it can open one (`privateTabs`). The main window's page, which tells the server who is on what, is told only of the shared windows, and each private window's page only of the private ones.
- **It reads, and records nothing.** As Chrome's Incognito, its address bar suggests the person's bookmarks and the shared windows' history, which it never adds to, and the private windows' own open tabs, never a shared one; it asks the search engine for no suggestion. Its downloads are listed in the private windows alone, never in a shared one, and forgotten with the last private window; their files stay.
- **The person's pages stay in the shared windows, as in Chrome.** The history, the site settings and the extensions, asked for from a private window, open in the shared window used last, as Chrome opens its history and settings in a normal window. The downloads page opens in the private window, with its downloads, and the bookmarks page too, reading and editing the person's bookmarks, its links opening in private tabs, as Chrome's do in Incognito.
- **No extension runs in one, and none can be allowed.** Electron cannot load an extension into an in-memory session (**Read** in Electron v44.0.0, `docs/api/extensions-api.md`: "Loading extensions into in-memory (non-persistent) sessions is not supported and will throw an error."). Chrome's per-extension "Allow in Incognito" would need private windows kept on disk, which is what they exist not to do, so it is left out. The extensions menu says that extensions don't run in private windows.

## Costs

- **No private tab beside the bots' tabs.** Someone who wants one page kept from the bots for a moment opens a window for it.
- **Private windows are not separate from each other.** Two private windows share their sign-ins, as Chrome's do; separate throwaway sessions would need another kind of window.
- **The server's private-tab path is unused.** Its handling of a host's private tabs (`privateTabs` in the hello, a private tab's pop-ups) stays in the protocol, for hosts of other versions, but no host sends one today.

## Rejected

- **Keeping private tabs in shared windows, beside private windows.** Two ways to the same thing, and the private tab was the one people misread: a dark window is hard to mistake for a shared one, and a tab is not.
- **A partition per private window.** It is not what `Ctrl+Shift+N` means in Chrome, and a sign-in made in one private window would be missing in the next.
- **Drawing a private window in the person's theme, with only the mark.** A custom theme can be dark too, and then nothing but a small mark would tell the two kinds apart.
- **Keeping private windows on disk to allow extensions in them.** Private browsing would then leave its data on disk until it is cleared, which a crash would skip.
