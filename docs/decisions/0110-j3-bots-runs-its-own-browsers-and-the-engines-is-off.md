# 0110: J3 Bots runs its own browsers, and the engine's is off

**Status:** Accepted for 0.16. Its hosts' identity is amended by [0112](0112-j3s-browsers-say-what-they-are.md), where the desktop's browser shows by [0125](0125-the-browser-is-its-own-window-and-its-way-in-is-in-the-sidebar.md), the server browser's profile and what private browsing runs by [0129](0129-j3s-browsers-run-extensions-and-ublock-origin-lite-comes-with-them.md), private browsing, which is windows, by [0169](0169-private-browsing-is-a-window-as-in-chrome.md), and what a bot's pointer shows by [0184](0184-a-bots-pointer-marks-its-target-and-says-what-it-will-do.md). Amends [0109](0109-a-new-bot-can-browse-the-web-and-the-operator-turns-it-off.md): the switch it describes now gives a bot J3 Bots' browser, not the engine's. Amends [0037](0037-the-server-types-a-saved-login-into-the-bots-tab.md): the fill moves into J3 Bots' own driver. Withdraws [Proposal: a typed secret in the engine's browser](../proposals/engine-browser-secret-input.md).

## Context

Until 0.15 a bot browsed in the engine's headless Chromium, on the server's machine. J3 Bots only watched those tabs and let a person take them over ([Engine: the bot's browser](../architecture/engine.md#the-bots-browser)). That left four problems:

- Sites saw a headless browser on a server, often in a data center. Many refused it or asked for checks a bot cannot pass.
- A person's sign-ins lived in one profile on the server. Signing in meant doing it in a remote view of that browser.
- The fill of a saved login could not check which field had focus, or in which frame. Only the engine knew. Closing that gap needed a change to T3 Code.
- Every change to how a bot browses waited on T3 Code's preview feature, which is built for a developer's preview, not for bots that work alone.

The owner wants a browser that is well made and works with real sites, for bots that work alone and with the person when needed.

## Decision

**J3 Bots runs the browsers its bots use. The engine's browser is off for every bot, and nothing is asked of or changed in T3 Code.**

### Where a tab runs

- **The desktop first.** A bot's new tab opens in the desktop app the person used last. Sites see a real browser on the person's own connection.
- **The server as fallback.** With no desktop connected, the tab opens in the server's own browser, which keeps at most three tabs live: past that, the least used idle one is parked, and with none idle a new one is refused.
- **A tab outlives its host.** A desktop that goes away has its tabs parked after a short grace, and a server tab unused and unwatched for a few minutes is parked too. A parked tab keeps its ref and its address, and opens again where tabs open now when a bot uses it; the bot is told the page was opened again.
- **Local mode** uses the desktop app's browser only. It never starts one on the server: the app starts its server with the server's browser off (`J3_BROWSER_SERVER_HOST=off`).
- Both hosts ship in 0.16.
- **The server's browser is full Chrome for Testing** in its new headless mode. It is not `chrome-headless-shell`, the old headless mode, a separate build that is not the browser Chrome is. The server downloads it on first use into J3 Bots' own home. Playwright, which drives it, reads its own files from beside its modules, so the server build carries it as a package in `node_modules/` beside the bundle instead of bundling it. Each platform's version and SHA-256 are pinned. It renders at a device scale factor of 1.
- **Each host says what it is** ([0112](0112-j3s-browsers-say-what-they-are.md)): the desktop's browser names itself as a Chromium build does ([0151](0151-the-desktops-browser-names-itself-as-chromium-does.md)), and the server's browser is headless Chrome under automation. Until 0.17 both presented themselves as Google Chrome.

### Shared tabs

- **A tab is durable.** It has a ref of its own, which stays the same when the tab moves between hosts or the server restarts.
- **Bots see every tab**, the person's included, and may act on any of them. Several bots may work on one tab.
- **A lease decides who acts.** An action takes the tab's lease, and others wait in a short queue. Reading never waits. Nobody hands a tab over.
- **The person always wins.** Their input takes the tab at once. Their hold ends 10 s after their last input, and bots may act again. "Wait for me" holds the tab until the person says to go on.
- **Reading is not using.** A bot's snapshot or wait never takes the tab, and the person moving the pointer over it does not either. Their click, scroll, key, typing or address does.
- **The person sees who is there,** as a browser would show it: a bot's face on the tab's icon, and each bot's own pointer on the page with its name. While a bot's pointer goes to an element to act on it, it marks the element's corners and says what it is to do there, and nothing more, until a beat after the action ([0184](0184-a-bots-pointer-marks-its-target-and-says-what-it-will-do.md)). The conversation keeps its steps. No coloured frames, bands or banners.

### The person's browser

- **The desktop app is a browser the person uses**, always in a window of its own ([0125](0125-the-browser-is-its-own-window-and-its-way-in-is-in-the-sidebar.md)), with what they expect of one: tabs, history, downloads, find, zoom, print and a browser's shortcuts. Typed text that is no address searches with Google.
- **Its history stays on the computer.** It is never sent to the server.

### Private windows

- The person can open a private window on the desktop ([0169](0169-private-browsing-is-a-window-as-in-chrome.md)).
- Bots never see one: its tabs are not listed to them, and nothing of them is synced.
- Their cookies and storage are their own, shared by the private windows open at a time, and are gone when the last of them closes.
- They run no extension ([0129](0129-j3s-browsers-run-extensions-and-ublock-origin-lite-comes-with-them.md)).

### Sign-ins

- **One jar, on the server.** It holds cookies, `localStorage` and, within limits, `IndexedDB`. It is sealed under a key derived from the vault's data key, so it opens with the secrets and with nothing else, and names no site on disk.
- **Every host shares it.** Each desktop sends its changes as they happen and receives the others'. The server's browser starts from the jar each time, in a profile of its own that is thrown away when it closes ([0129](0129-j3s-browsers-run-extensions-and-ublock-origin-lite-comes-with-them.md)). A host that comes back is agreed with the jar from what both held when they last agreed, so neither side's changes meanwhile are lost.
- **Session cookies are kept.** A host that restarts or closes when idle is no reason to sign out.
- **Signing out wins.** The person signs out of one site or of all, everywhere at once: its cookies are removed and what its pages stored is cleared. A host that was away is signed out before anything it holds is taken back, and a cookie removed is not brought back by one that still held it.
- **Today's sign-ins move once.** A copy of the engine's profile is read once, on the server, with no request leaving the machine, and what it holds goes into the jar. The profile is then deleted.
- **The desktop encrypts its cookies** on disk, with Electron's `EnableCookieEncryption` fuse.
- **IndexedDB is carried within limits.** The jar keeps the databases of every origin a shared tab showed, never a private tab's, and of those moved from the engine's profile: at most 5 MiB per origin, encoded, and 64 MiB for the whole jar. An origin over its limit keeps no databases in the jar; its cookies and `localStorage` still sync, and Settings → Browser marks its site as too big to carry between browsers. A sign-in kept in IndexedDB alone, as Firebase's is, then survives a move between browsers.
- Importing sign-ins from the person's own Chrome or Firefox comes later.

### What comes from T3 Code

T3 Code's MIT license lets J3 Bots reuse its code with attribution. J3 Bots does not fork it, and the engine runs unmodified. Ported, with attribution in each file and in `packages/browser/NOTICE` and `apps/desktop/NOTICE`:

- the accessibility snapshot, its refs per page generation, and the refusal of a stale ref;
- the masking of password values and of `data:` payloads;
- the page actions, script evaluation and waiting;
- the CDP relay that lets Playwright drive one desktop tab, through that page's own debugger;
- a hidden desktop tab that keeps painting while it is driven, and a download placed by who began it;
- the permissions a desktop page holds without asking.

The import of sign-ins follows in later work.

### What the engine keeps

Provisioning sets the engine's `enableAgentBrowserAccess` to `false`, whose default is on (**Read** at `bc0f04d`), and the adapter removes the per-project access earlier releases turned on. Claude Code gets the engine's browser tools removed from its tool list (**Verified**, 2026-11); Codex, which takes no such list, still lists them, and the engine refuses every call (**Read** at `bc0f04d`; a real-engine conformance case checks the refusal). The details are in [Engine: the bot's browser](../architecture/engine.md#the-bots-browser). The adapter keeps no browser call: after the sign-ins made there before 0.16 move into the jar, it deletes the engine's old profile and the browser the engine downloaded as files. The rest of its browser code is gone: only `packages/engine-t3` ever knew it, and J3 Bots' browser knows nothing of T3 Code.

## Consequences

- J3 Bots writes and keeps its own browser tools, driver, viewers and sign-in sync. Much of the hardest part is ported, but the work is large.
- The fill of a saved login can check the field and its frame beside the page, before it types. The proposal to T3 Code is no longer needed.
- A person's sign-ins reach the server, sealed at rest. A bot misled into using its shell can open them there, as it can every secret ([Security: trust model](../architecture/security.md#trust-model)).
- A desktop that is asleep or closed sends a bot's new tab to the server. A server tab moves to a desktop only once it was parked, unused, and a bot opens it again while a desktop is there.
- [Architecture: the browser](../architecture/browser.md) names each piece and the work that builds it.

## Rejected

- **Driving the engine's browser from J3 Bots.** It keeps every problem above and leans on T3 Code's private surfaces.
- **Asking T3 Code for a secret-typing action.** Withdrawn: J3 Bots can now check the field itself.
- **`chrome-headless-shell` on the server.** It is a separate build, not the browser Chrome is, and compatibility with real sites comes first.
- **Separate sign-ins per host.** A person who signs in on the desktop would be signed out on the server.
