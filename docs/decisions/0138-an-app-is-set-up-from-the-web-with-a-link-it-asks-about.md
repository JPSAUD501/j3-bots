# 0138: An app is set up from the web with a link it asks about

**Status:** Accepted for 0.21. Changes how the desktop app takes a pairing link, which until now only filled in its screens.

## Context

Someone who uses J3 Bots in a browser and wants the desktop app or the Android app has to find the release, install the app, then type the server's address and a code, or scan one. The browser already knows the server and can make a code (`pairing.start`), so it can hand both to the app.

A web page reaches an installed app through the app's link scheme. The desktop app registers `j3bots:` on every system as it installs, and the Android app takes `j3bots:` links on its main activity (**Read**: `@expo/config-plugins` 58.0.13, `build/android/Scheme.js`). Any web page can ask the system to open such a link, so whatever the link carries, the app can't tell who sent it.

The desktop app already read `j3bots://pair?server=…&code=…`. It put the server in the server address screen and the code in the pairing screen, and the operator pressed Continue and then Pair. The code sat in the link's query.

## Decision

**The web client opens the app at a pairing link that names the server, with the code as its fragment. The app shows that server and connects only when the operator presses Connect.**

- **One link for both apps**, `AppPairingLink` in `packages/contracts`: `<scheme>://pair?server=<origin>#<code>`. The code is the fragment, as in the server's own pairing link (`<origin>/pair#<code>`), so nothing that logs a URL's query, such as a proxy in front of the Android setup page, gets it. A link with the code in its query is refused.
- **A question, not a command.** The app shows "Connect to this server?", the server's address in full, and a name for the device, with Connect and Not now. Only Connect pairs. A link never changes the server an app keeps. The desktop app takes a link's server only before one is named. A paired phone keeps its pairing. A link for another server is refused, and the app says so.
- **One press, one code.** Each press that opens an app makes a new code. A code still works once, expires in five minutes, and counts toward the lockout after wrong codes. The app opened again after it is installed gets a code nothing spent.
- **Android by Chrome's `intent:` link**, `intent://pair?server=…#<code>#Intent;scheme=j3bots;package=dev.j3bots.mobile;S.browser_fallback_url=…;end`. It names the app's package, so no other app is handed the code. Where the app is missing, Chrome opens the setup page, `<origin>/setup/android#<code>`, which offers the APK of the server's release. Android takes everything before the last `#` as the link, so the code stays its fragment (**Read**: `Intent.parseUriInternal`, AOSP `frameworks/base` at `1cdfff5`). From a computer, Settings shows a QR code of that setup page.
- **The release's own files.** Where the app is not installed, the page offers the files of the release the server runs, for the browser's system. Those apps speak the server's protocol and update from there.

## Consequences

- Setting up an app takes one press and one Connect where the app is installed, and a download and an install where it is not.
- The desktop app's pairing link changed shape. A link written in the old form, with the code in the query, now says it can't be opened. Only the web client and the desktop app's own tests wrote one.
- The desktop flow is **Verified** on Linux with the development build. Nothing was run on macOS, on Windows, with a packaged AppImage or deb, or on an Android phone. How a browser treats a link no app takes is **Assumed**, so the page always offers to open the app again.

## Alternatives considered

- **Android App Links** (`https://` links verified with `autoVerify`). Android checks at install time the hosts the app's manifest names, over HTTPS, against a file at each one. A self-hosted server is often plain HTTP at a private address or a Tailscale name, and in any case its address is none of the hosts the release names.
- **Pairing as the link opens.** That is faster, but any page could pair an operator's app with a server of its choosing. The extra press is what makes the link safe to open.
- **Handing the app a device token instead of a code.** That needs no pairing step in the app, but a token in a link outlives the five minutes a code has and works more than once.
- **One code kept for the whole setup.** It would need no new request, but a code works once and lasts five minutes: an Open press after a download, or after an earlier Connect, would often hand the app a code that is expired or already spent.
