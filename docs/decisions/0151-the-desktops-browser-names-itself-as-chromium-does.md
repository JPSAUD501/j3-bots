# 0151: The desktop's browser names itself as Chromium does

**Status:** Accepted for 0.22. Amends [0112](0112-j3s-browsers-say-what-they-are.md): the desktop's browser no longer names Electron or the app in its user agent. The rest of 0112 holds.

## Context

From 0.17 the desktop's browser sent Electron's user agent, with the app's token made `J3/<version>` (0112):

```
Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) J3/0.21.2 Chrome/152.0.7977.169 Electron/44.10.1 Safari/537.36
```

Some sites take any agent with `Electron/` in it for an app that embeds them, and refuse to serve their web app to it. Microsoft Teams is one. Its server sends the same request somewhere else depending on the agent alone:

- With Chrome's or Edge's agent, `teams.microsoft.com/v2/` answers 200.
- With the desktop's, it redirects to `/statics/evergreen-assets/tabs/v2/`, a blank page.

Network, cookies and service workers were ruled out (**Verified** by the owner on 2026-12-01, [#555](https://github.com/JPSAUD501/j3-bots/issues/555)). So the person could not open Teams in the app's browser, and neither could a bot.

The owner's rule is unchanged: the browser works as a Chromium browser would, and gets around nothing.

What a Chromium build sends is fixed by Chromium itself (**Read** at 152.0.7977.169, `components/embedder_support/user_agent_utils.cc`):

- Its agent is `Mozilla/5.0 (<platform>) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/<major>.0.0.0 Safari/537.36` (`BuildUserAgentFromOSAndProduct`).
- The minor version is reduced to `.0.0.0` (`kReduceUserAgentMinorVersion`).
- The platform is one string per system, whatever its version or processor (`GetUnifiedPlatform`):
  - `Windows NT 10.0; Win64; x64` on Windows;
  - `Macintosh; Intel Mac OS X 10_15_7` on macOS;
  - `X11; Linux x86_64` on Linux.
- **Verified** on Chrome for Testing 151.0.7922.34: headless, it sends `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/151.0.0.0 Safari/537.36`.

Chromium builds of other makers send the same agent. They tell themselves apart in the client hints, by their brands.

## Decision

**The desktop's browser sends the agent a Chromium build of its version sends, and Electron's own client hints, which are Chromium's.**

- **The agent.**
  - It is `chromiumUserAgent` in `apps/desktop/src/browser/userAgent.ts`: Chromium's platform for the system, and `Chrome/<major>.0.0.0` from `process.versions.chrome`, the Chromium Electron runs.
  - It names no `Electron/` and no app.
  - It is set as `app.userAgentFallback` before the app is ready (`setBrowserSwitches`), so every session sends it. That covers the shared and private partitions, their extensions' workers, and the agent the Web Store is asked with.
  - Pages, workers and requests all carry it, and `hello` reports it.
- **The client hints stay Electron's**, which are Chromium's own: the brands `Chromium` and its GREASE brand (`Not?A_Brand` at 152), with no Google Chrome, and the real full version in `fullVersionList`. Electron sets no brand of its own there, so nothing is changed.
- **The app's own windows keep their agent.** The app's default session, which only the app's own pages, its updater and its server checks use, takes Electron's agent with the app's token, `J3/<version>`, once the app is ready (`appUserAgent`).
  - The web client reads `Electron/` there to name a paired device as the desktop app.
  - The app's token has no "bot" in it, as 0112 says.
- **Verified** on Linux with Electron 44.10.1, by a session given Chromium's agent without `Electron/` or the app:
  - The page, a worker, a navigation and a `fetch` all carried the agent the session was given.
  - The brands are `Not?A_Brand` and `Chromium`, `fullVersionList` gives `Chromium` 152.0.7977.169, and a page's `fetch` carries the same in `sec-ch-ua`.
  - A window of the default session kept its own agent.
  - `browserHost.test.ts` checks the same of the browser itself, in the page and in its requests.

## Consequences

- **Sites that refuse `Electron/`** get what a Chromium browser sends. Whether Teams then opens is **Assumed**, from the owner's test with Chrome's agent: no run of the app has opened it yet.
- **No site can tell the browser from another Chromium build by its agent.** The brands still say Chromium and not Google Chrome, so the browser claims nothing it is not.
- **A site that reads `Electron/` to treat the browser as an app** treats it as a browser now. That is what it is.
- **Google's sign-in may treat the browser differently.** 0112 cited published tests that admitted an Electron that names itself. How Google treats Chromium's own agent, with Chromium's brands, in Electron is not known (**Assumed** either way).
- **The Chrome Web Store's page** still shows its notice to switch to Chrome, since the brands name no Google Chrome (**Assumed**).
- **No word in the agent says "bot"**, so a site that hides things from crawlers, as Mercado Livre's sign-in does (0112), shows them.
- **The server's browser is unchanged.** It still sends `HeadlessChrome/<version>`, its own true name, with `navigator.webdriver` true (0112).

## Rejected

- **Keeping `J3/<version>` and dropping only `Electron/`.** No Chromium build sends a token there, and a site that sniffs for anything unusual would still refuse it. The app's name says nothing a site needs.
- **Electron's full version in `Chrome/`.** Chromium has sent `<major>.0.0.0` since its agent reduction; the full version is in the client hints, as in Chromium.
- **Adding a Google Chrome or Microsoft Edge brand**, or another browser's agent. The browser is neither.
- **A plain Chromium agent only for the sites that refuse Electron.** A list of sites to treat differently is a workaround that never ends, and a page would see a different identity from one site to the next.
