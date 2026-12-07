# 0161: The desktop's browser looks names up securely as Chrome does

**Status:** Accepted for 0.26.

## Context

Chrome looks names up over an encrypted connection (DNS over HTTPS) when the computer's DNS service offers one, or through a service the person picks (**Use secure DNS**). It also sends a page asked for over plain `http:` to its `https:` address first, and loads the plain one only when the site has no secure connection that works (HTTPS upgrades); with **Always use secure connections** on, it warns before such a site loads.

The desktop's browser is Electron's Chromium. Electron resolves names as Chromium does, and lets the app set secure DNS for the whole app: off, automatic, or one set of services alone (`app.configureHostResolver`, **Read** in Electron 44's `app` documentation).

It has none of the HTTPS upgrades: they live in Chrome's own layer, not in the content layer Electron embeds (**Read** in Chromium 152.0.7977.169, `chrome/browser/ssl/https_upgrades_interceptor.cc`). An app can rebuild them in two places, and neither holds:

- **A session's `webRequest`.** Once a session has an `onBeforeRequest` listener, the browser's extensions block nothing in it: uBO Lite let a page's request to an ad server through with one listening on `http://*/*`, and also with it narrowed to main frames (**Verified** on Electron 44.10.1, sandboxed, by `browserExtensions.test.ts`). Upgrades there would turn off the content blocker the browser comes with (decision 0129).
- **The tab's navigation events.** `will-navigate` and `will-redirect` can stop a navigation and start another, but they do not say its method (**Read** in Electron 44's typings). A form sent with `POST` to a plain address would be sent again as a `GET`, without what the person filled in.

## Decision

**Secure DNS is on through the computer's own DNS service, as in Chromium, and the person can pick another service or turn it off, in Settings → Browser → Security on that computer. The desktop's browser loads a plain `http:` address as asked, with Not secure in the bar, and has no Always use secure connections.**

- **Automatic**, as Chromium's own default: DNS over HTTPS where the computer's DNS service offers it, and as before where it does not.
- **One service**: Cloudflare, Google or Quad9, or another by its `https:` address, which is then the only one asked.
- **Off**: the computer's resolver alone.
- **The whole app.** The setting holds for the app's own connection to its server too, since Electron has one resolver.

## Costs

- **A service the person names answers for everything.** With one picked, a name it cannot answer is not found, for the app's server too. A wrong address in Settings is refused; a service that stops answering is not noticed by the app.
- **Plain HTTP stays plain.** A link a site never updated loads over plain HTTP where Chrome would load the site's secure address. The bar says Not secure, as it did.

## Rejected

- **HTTPS upgrades through `webRequest` or the navigation events.** Each breaks something the person relies on, as above.
- **Safe Browsing.** Chrome checks pages against Google's lists of dangerous sites. Electron has no Safe Browsing (no API or switch for it in Electron 44's typings, **Read**), and building it would mean sending what the person and the bots browse, hashed, to a third party through an API whose free terms exclude commercial use.
- **A secure DNS service by default.** It would send every name the app looks up to one company, where the computer's own service, with DNS over HTTPS when it can, is what Chromium does.
