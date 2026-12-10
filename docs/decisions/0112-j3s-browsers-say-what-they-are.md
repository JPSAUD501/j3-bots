# 0112: J3's browsers say what they are

**Status:** Accepted for 0.17. Amends [0110](0110-j3-bots-runs-its-own-browsers-and-the-engines-is-off.md): its hosts no longer present themselves as Google Chrome. Where a sign-in for a bot is done is amended by [0125](0125-the-browser-is-its-own-window-and-its-way-in-is-in-the-sidebar.md), and from 0.28 by [0185](0185-a-bots-request-for-help-is-done-in-its-own-tab.md): in the bot's own tab, which no bot drives while the card waits. The desktop's browser names itself as Chromium does, without `Electron/` or the app, from 0.22 ([0151](0151-the-desktops-browser-names-itself-as-chromium-does.md)).

## Context

In 0.16 both of J3 Bots' browsers claimed to be Google Chrome. The desktop's Electron sent Chrome's user agent without `Electron` or the app's name, and the Google Chrome brand in its client hints, and it added the navigation hints Electron leaves out to its requests. The server's Chrome for Testing hid that it runs under automation (`--disable-blink-features=AutomationControlled`, no `--enable-automation`), and it gave a user agent without `Headless`.

The owner's rule: J3's browsers behave as honest Chromium browsers. They never disguise themselves, and they never get around a site's checks.

Google's browser standards ask the same of a browser that signs in at `accounts.google.com`. It "must identify itself clearly in the User-Agent", "must not proxy or alter the network communication", including "Rewrite HTTP headers", and "must not provide automation features" (**Read**: [Google Developers Blog, 2020-08-28](https://developers.googleblog.com/guidance-to-developers-affected-by-our-effort-to-block-less-secure-browsers-and-applications/)).

The W3C WebDriver spec sets `navigator.webdriver` "when the user agent is under remote control" (**Read**: [WebDriver](https://www.w3.org/TR/webdriver2/)). A bot's tab is under remote control.

## Decision

**Each of J3's browsers names itself as it is, sends what that browser sends, and says it is under automation whenever a bot may drive it.**

### The desktop's browser

- **Its own identity.** The user agent a Chromium build of its version sends, in requests and to the page's script alike, with Electron's own client-hint brands, which are Chromium's ([0151](0151-the-desktops-browser-names-itself-as-chromium-does.md)). Some sites refuse an agent that names Electron, Microsoft Teams among them.
  - **No word "bot" in any agent of the app's.** The app's own windows keep Electron's agent, where Electron puts the app's name and version between the engine and `Chrome/`: the package's in development (`@j3-bots/desktop/0.0.0`), the product's when packaged. J3 makes that one token `J3/<version>` (`appUserAgent` in `apps/desktop/src/browser/userAgent.ts`). Both of Electron's names say "bots", and sites read "bot" in an agent as a crawler's. Mercado Livre's sign-in page leaves out its "Sign in with Google" button for an agent with "bot" in it: its server leaves Google's client id out of the page, and the button loads Google's script only with one (**Verified** on 2026-12-01: the same page in Chrome for Testing showed the button with Chrome's agent and lost it with only `bots` added to that agent, and the desktop showed it once its token was `J3/`). So a token of J3's never contains "bot", and the browser's agent has none.
  - The brands are `Not?A_Brand` and `Chromium`, with no Google Chrome.
  - A navigation carries no `sec-ch-ua` headers.
- **Nothing added to its requests.** The extra navigation hints are gone.
- **FedCM is off.** Electron exposes `IdentityCredential` but draws no account chooser, so a "Sign in with Google" button that asks FedCM fails silently (**Assumed**, from published third-party tests: [cloudlands-fe #4825](https://github.com/intent-hq/cloudlands-fe/pull/4825)). The desktop starts with `--disable-blink-features=FedCm`, so the API is truthfully absent and such a button falls back to its pop-up, as it does in Firefox and Safari.
  - **Verified** on Electron 44.10.1: `IdentityCredential` is undefined with the switch and a function without it.
  - A click in another site's sign-in frame opens its pop-up, with `window.opener` kept. **Verified** on Electron 44.10.1 under Xvfb, with an X11 click by a person's input and with the debugger's.
- **A tab says it is under automation only while a bot is on it.** The server tells the host whenever that changes (`tab.automation`, and `automated` when it asks for a tab), and the host sets `Emulation.setAutomationOverride` on the tab's page and on every frame of another site in it, so `navigator.webdriver` is true there.
  - It is set before a bot's page work: a new tab says so from its first page, and a tab opened again for a bot too.
  - A pop-up a site opens from a bot's tab says so too, but only once its first page has loaded. Its debugger can attach only then: a view whose debugger attaches before its first load draws no frames (**Verified** on Electron 44.10.1). So that page's script reads false until it has loaded, a limit of this version.
  - It ends once no bot was on the tab for 30 minutes, as the server counts "on".
  - It ends while a bot's request for help waits on the tab, when no bot may work there ([0185](0185-a-bots-request-for-help-is-done-in-its-own-tab.md)).
  - A tab only the person uses says false. That is what it is: no automation drives it.
  - **Verified** on Electron 44.10.1: the override changes `navigator.webdriver` in the page at once, survives a navigation to another site, and turns off again. A frame of another site runs in a process of its own, so it needs the override sent to its own debugger session.
- **Signing in for a bot happens in a tab no bot drives.** While a bot's request for help (`request_browser_help`) waits, the server keeps every bot out of its tab and tells the host no automation drives it, so the person signs in in the bot's own tab, which says so truthfully ([0185](0185-a-bots-request-for-help-is-done-in-its-own-tab.md)). When the bot's tab runs elsewhere, a sign-in or a passkey, which the server's browser has none of ([0145](0145-a-page-that-asks-for-a-passkey-is-seen-and-never-left-hanging.md)), is done in a new tab of the person's own at the bot's page, and the shared sign-ins carry the session to the bot's tab.

### The server's browser

- **It says it is headless Chrome under automation.** It drops the switches that hid automation, the user-agent override and the client hints it made up. Chrome for Testing then reports what it is: `HeadlessChrome/<version>`, with `navigator.webdriver` true, and nothing changed in its requests. A check runs against it on a local page.
- **FedCM is off there too**, with the same Blink switch. Playwright passes its own `--disable-features`, and a second one would replace that list.

### What J3 does not do

- **Nothing that copies Chrome.** No `window.chrome.app`, `csi` or `loadTimes`, no Google Chrome brand, and no Firefox user agent, on any site. The agent Chromium sends is the one every Chromium build sends, Chrome's among them ([0151](0151-the-desktops-browser-names-itself-as-chromium-does.md)).
- **No steering on a sign-in page.** J3 neither blocks a bot on Google's or Microsoft's account sign-in nor tells it in its prompts what to do there. A saved login the bot may use fills there as on any other site, and whether to fill a login there is the bot's own decision.

## Consequences

- **Google may refuse sign-in** in the server's browser, and possibly on the desktop. A `HeadlessChrome` agent was refused at the account lookup even before automation came into it (**Assumed**, from published third-party tests: [t3code#20867](https://github.com/pingdotgg/t3code/issues/20867)). On the desktop, published tests from October 2026 admitted an Electron that names itself and refused one that claims to be Chrome (**Assumed**, from published third-party tests: [catamorphic #260](https://github.com/opencx-labs/catamorphic/pull/260), [ostia #661](https://github.com/aurigax-ai/ostia/pull/661)). Google's check is a risk score, so this is not certain. How it treats the desktop's agent since [0151](0151-the-desktops-browser-names-itself-as-chromium-does.md), Chromium's own, is not known.
  - Whether Google admits J3's desktop is not **Verified**: it is the owner's test, with a fake address first, then a test account.
  - When Google refuses, J3 gets around nothing. For Google's data, a connector is the way both companies sanction.
- **A session the person started may be refused** later, when it is used in a browser that says it is automated. **Assumed**: some sites will challenge such a session or sign it out.
- **Mercado Livre leaves its Google button out for the server's browser too**, whose agent says `HeadlessChrome` (**Verified** on 2026-12-01). That is what it is, so it stays.

## Rejected

- **Presenting as Google Chrome**, as 0.16 did. It is a claim J3 cannot make truthfully. On the evidence above, it is also the identity Google refuses.
- **Electron's agent sent only to Google's sign-in hosts**, as some Electron apps do. A page would then see one identity in its script and another in its requests.
- **Copying `chrome.app` and Chrome's other page APIs** so Google takes the browser for Chrome. It is a disguise.
- **Hiding automation on the server**, as 0.16 did. Its pages are always driven by a bot.
- **`navigator.webdriver` true on every desktop tab.** A tab only the person uses has no automation driving it, so saying it does would be untrue, and it would keep the person from signing in honestly.
