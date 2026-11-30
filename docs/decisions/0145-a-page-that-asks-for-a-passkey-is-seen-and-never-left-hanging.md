# 0145: A page that asks for a passkey is seen, and never left hanging

**Status:** Accepted for 0.22. Builds on [0112](0112-j3s-browsers-say-what-they-are.md), whose help cards it follows, and on [0115](0115-what-a-page-may-have-and-never-while-a-bot-drives-it.md), whose prompts under the toolbar it matches.

## Context

A site that signs in with a passkey or a security key calls WebAuthn (`navigator.credentials.get` or `create` with `publicKey`). In J3 Browser that call could hang with nothing on the screen:

- **Electron draws none of Chromium's own dialog** on Linux and macOS, and does not end a request at the page's `timeout`. A request with a 10 s time was still waiting at 40 s, one with no time had not ended at 500 s, and every request made meanwhile failed as already pending. A security key that the person touches still answers, and the page's own `AbortSignal` still ends a request (**Verified** on Linux, Electron 44.10.1 and 45.5.0, under `xvfb-run`). The page has no way to tell the person to touch a key, so the page waits until it is reloaded.
- **Windows** sends the request to the system's `webauthn.dll`, which draws its own dialog (Windows Hello, a security key, a phone) (**Read** in Chromium's source; **Assumed** in a packaged app, not run on Windows here).
- **The server's browser**, headless Chrome for Testing, has no authenticator and no person at it. A request there waits with nothing to answer it (**Verified** on Playwright's Chromium build 1234, headless, on a page of `localhost`).
- **No CDP event says a request started.** The `WebAuthn` domain gives a virtual authenticator for tests, and no event for a real request.

Electron 45 was looked at as a way out. Its new `app.configureWebAuthn({ platformPasskeys })` offers macOS's passkeys only to an app signed with a team's identity and a provisioning profile, and only for sites whose Associated Domains file names the app: no browser can have that for every site. It adds nothing on Linux or Windows, and no dialog (**Read** in Electron 45.5.0's typings and release notes, and Apple's documentation). Touch ID, already in 44, needs a keychain group of a team's identity. The Mac build is signed ad hoc, so it gets neither.

## Decision

**The driver sees each request a page makes for a passkey or a security key, and the host decides what happens to it. On the desktop it waits for the person, who sees it under the toolbar and can cancel it. On the server it is refused at once, and the bot asks the person with a help card.**

- **Seeing a request.** Before the page's own script, each document runs a script of the driver's in the page's world. It takes a binding of a random name off the page's global, so only it can tell the driver, and it wraps `get` and `create`. A request goes on exactly as the page made it, to the same browser, with a signal of the driver's beside the page's own. The driver hears when it opens and when it ends. A call for any other credential, and a passkey offered in a field's suggestions (`mediation: "conditional"`), which waits by design, pass untouched.
- **The page's state says it.** A tab's page state carries `passkey`: `sign-in` or `register`, the site that asks, and `waiting` or `refused`. The bot reads it in its snapshot and tab list, as facts. Nothing tells the bot what to do with it.
- **On the desktop, the person answers.** The request waits for the person's key. The window draws a strip under the toolbar on Linux and macOS: the site, what it asks, and that a security key works by touch here, while a passkey on a phone or saved on the computer does not yet. **Cancel**, or Escape, ends the request with `NotAllowedError`, as Chromium's own dialog's cancel does, and the page offers its other ways in. The driver also ends a request at the page's own `timeout`, which Electron does not. On Windows the system's dialog shows, so no strip is drawn. A bot's tab on this computer is treated the same: the person answers with their key.
- **On the server, the page is told no.** The driver refuses every request at once, so the page never hangs and offers its other ways in. The page's state says `refused` until it navigates. The bot asks for help as for any step only a person can do (`request_browser_help`, reason `passkey`). On the desktop, the card's **Open browser** opens the card's site in a tab of the person's own, where their key works, and the shared sign-ins carry the session to the bot's tab. When the bot's tab already runs in that app, the card opens that tab. The card says a passkey works only in the app on a computer.
- **Electron stays on 44.** Upgrading would bring nothing for passkeys in an app signed ad hoc.

## Consequences

- A page's script can tell that `get` and `create` are not the browser's own functions. Nothing pretends they are. A site that refuses a wrapped function would refuse a passkey manager's extension too.
- The script runs from a document's start. A pop-up's first document, which loaded before its tab was driven, is not watched. Neither is a frame of another site that the desktop runs in a process of its own, since its CDP reaches only the page's target (**Assumed**). Such a request still works with a key on the desktop and is still told no by its own `timeout`; it is only not drawn.
- Only a security key that asks for no PIN works on Linux and macOS: Electron answers a key that asks for a PIN with `NotAllowedError` until it has a way to enter one (electron/electron#55426, open). A phone's passkey (hybrid) never starts, though `getClientCapabilities` claims it can.
- The macOS system passkeys and Touch ID come only with a build signed with a team's identity. This record then needs revisiting, with Associated Domains still ruling out `platformPasskeys`.

## Alternatives considered

- **Upgrading to Electron 45.** It adds macOS platform passkeys that need a signed app and per-site Associated Domains, so not for a browser; nothing for Linux or Windows; and no dialog. It costs a Chromium jump, a native module rebuild, and a check of the extensions patch and electron-builder.
- **Turning WebAuthn off on the server** (`--disable-blink-features=WebAuth`). It hides `PublicKeyCredential` only; a direct `navigator.credentials.get` still hangs (**Verified** on Electron 44.10.1, which shares Chromium's flag).
- **A virtual authenticator on the server.** It would make passkeys that exist nowhere else, for accounts that are the person's, and the next sign-in from any other browser would not have them.
- **Polling the page for a pending request.** Nothing in the page says one is pending without wrapping the same functions.
