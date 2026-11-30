# 0141: The person's own Chrome shares the sites they choose, through an extension the desktop app relays

**Status:** Accepted for 0.21.

## Context

The person's sign-ins are one jar on the server, which every J3 browser agrees with ([0110](0110-j3-bots-runs-its-own-browsers-and-the-engines-is-off.md)). Most people already sign in to their sites in Chrome, Edge or Brave. Settings → Browser can bring a Chromium browser's cookies in once on Linux and macOS, but not on Windows: since Chrome 127, app-bound encryption lets only the browser itself open its cookies there, and J3 Bots does not get around a protection. A copy made once also goes stale as the person keeps using their browser.

An extension the person adds to their own browser reads and writes that browser's cookies through the browser's own API, with the browser's own prompt for each site. It needs a way to reach J3 Bots, and a way to be installed.

What each browser allows an extension that does not come from a store, as of Chrome 142:

- **Load unpacked**, from `chrome://extensions` with Developer mode on, works in branded Chrome on Windows, macOS and Linux. An unpacked extension is not held to the store (`InstallVerifier::MustRemainDisabled` is false for it, **Read** in `extensions/browser/install_verifier.cc` on `main`). Since Chrome 134 it runs only while Developer mode stays on (**Read**: [the chromium-extensions announcement](https://groups.google.com/a/chromium.org/g/chromium-extensions/c/cTdMVtxxooY)), and an organisation's policy can forbid Developer mode (`ExtensionDeveloperModeSettings`, **Read** in its policy definition). Edge has the same switch and button (**Read**: [Microsoft's sideloading page](https://learn.microsoft.com/en-us/microsoft-edge/extensions/getting-started/extension-sideloading)); Brave is **Assumed** to, as a Chromium build.
- **A `.crx` dropped on the page** stays disabled in branded Chrome on Windows and macOS, which enforce the store's list there, and is not on Linux (**Read** in `install_verifier.cc`, `GetExperimentStatus`).
- **`--load-extension`** is ignored by branded Chrome since 137, and the feature that turned that off went in 142 (**Read**: [the announcement](https://groups.google.com/a/chromium.org/g/chromium-extensions/c/1-g8EFx2BBY/m/S0ET5wPjCAAJ) and Chromium commit `04f6233c`). Chromium and Chrome for Testing still take it.
- **Policies** that force an extension in need an administrator (`full-admin-access` in each policy's definition), and outside the store also a domain or management on Windows and macOS (**Read** in `ExtensionInstallForcelist.yaml`).
- **`chrome://extensions` cannot be opened from outside.** A `chrome:` address on Chrome's command line is refused, but for one page cleaning tools use (**Read** in `chrome/browser/ui/startup/url_util.cc`, `ValidateLaunchUrlWebUnsafe`), and no system routes the scheme to Chrome (**Assumed**).

## Decision

**J3 Link for Chrome is an open-source extension the person loads unpacked in their Chrome, Edge or Brave, from a folder the desktop app makes. It shares only the sites the person picks there, each with the browser's own prompt, and reaches J3 Bots only through native messaging to the desktop app on the same computer, which relays it to the server as a host of the shared sign-ins that covers those sites alone.**

- **A host with a scope.** The server's sign-ins take a host's `scope`: the registrable domains it covers, by the whole Public Suffix List with its private names (`myapp.vercel.app`, not all of `vercel.app`), and never an address or `localhost`. A cookie whose own domain is of another site never crosses, either way, nor does a partitioned cookie whose top-level site is another: the jar a scoped host is reconciled with holds only its sites, so a cookie the browser lacks of another site is never taken as removed, and **Clear data of all sites** clears only its sites there. A site shared later is brought together with the jar as the store's own; one no longer shared is left as it is on both sides. The sites shared join Settings' list of sites.
- **Its own protocol.** The link is not a page host: it has no tabs. `BrowserLinkRpcs` (`packages/contracts`) has a hello with the store and the run, `cookies.read`, `cookies.write` and events (`cookies.changed`, `scope.changed`), on a socket of its own, `HTTP_PATHS.browserLink`, which the desktop dials with its device token, once per linked browser. The events start with the scope, and the server syncs nothing before it, so no change is lost between the hello and the first read; each read names the scope it was read under, so a site the person stopped sharing is never taken as signed out. The three-way agreement of a page host's cookies applies unchanged: `cookieStore` changes when the person clears the browser's cookies, `browserRun` each time the browser starts.
- **Native messaging, no network.** The extension holds no token and opens no connection: Chrome starts the desktop app's host for it and only for its id (`allowed_origins`), and the desktop relays what it says to the server, on a link of its own for each linked browser, dialed with the device token the desktop already holds. The extension's id is fixed by the `key` in its manifest. The desktop registers the host for the person alone, no administrator needed: under `HKCU` on Windows, in the browser's own folder of the person's on macOS and Linux. The desktop asks the person once whether to link a browser that reaches it.
- **Installed by hand, updated by hand.** The desktop writes the extension into a folder of its user data, and Settings → Browser says plainly how to load it: turn on Developer mode in `chrome://extensions` (an address the person types: the app cannot open it), press Load unpacked, pick the folder. The app says when the browser runs an older version than it carries; the person presses Reload there. The release carries the same extension as a zip, for anyone who builds or checks it themselves.
- **Google's sign-ins may not carry over.** Since Chrome 146 on Windows, Google can bind a sign-in to the device's TPM (Device Bound Session Credentials): its short-lived cookies are renewed only with a key that never leaves that Chrome, so copied ones stop working within minutes (**Read**: [Google's announcement](https://blog.google/security/protecting-cookies-with-device-bound-session-credentials/) and [the developer documentation](https://developer.chrome.com/docs/web-platform/device-bound-session-credentials)). Settings and the docs say so.

## Consequences

- The person's own browser and J3 Bots' stay signed in to the same sites, both ways, on every system, Windows included, without J3 Bots reading another program's files.
- Every site the person shares is the bots' too, as every sign-in in the jar is. The extension's popup and Settings say so.
- Developer mode stays on in that browser, and the browser may ask now and then whether to keep developer-mode extensions. A browser whose organisation forbids Developer mode cannot be linked.
- Updates are the person's to make. A store listing later needs no change but the store's own id beside the fixed one in `allowed_origins`: the store takes no manifest with a `key`, and gives the listing its own id (**Read**: [the manifest `key` reference](https://developer.chrome.com/docs/extensions/reference/manifest/key) and the chromium-extensions thread on locking an id).
- Clearing the browser's cookies does not sign J3 Bots out: the browser comes back as a new store and is signed in again to the shared sites from the jar. Unlinking in the popup has J3 Bots ask whether to keep the shared sites' sign-ins or sign out of them, and signing out in J3 Bots' Settings signs that browser out of its shared sites too.
- The link works only while the desktop app runs on that computer.

## Alternatives considered

- **Reading Chrome's cookies on Windows.** App-bound encryption is a protection the browser's maker put there; J3 Bots does not get around it.
- **The Chrome Web Store now.** It needs an account of the project's, which the project does not want yet. The code stays ready for one.
- **The extension talking to the server itself.** It would hold a token, and its traffic would leave the computer; native messaging keeps both on the desktop app.
- **Every site, with access to all of them.** The person would hand a whole browser's sign-ins to the bots at once, and the browser's prompt would say so in a single click. Site by site, they choose each.
- **A page host with no tabs.** The page host protocol carries tabs, files, logins and extensions; a host that answered all of that with "unsupported" would only hide which part is a link's.
