# 0160: The person may go past a certificate error, and a bot never does

**Status:** Accepted for 0.26.

## Context

Since 0.17 a page whose certificate the desktop's browser could not trust failed with **Back to safety** alone: the app left every such certificate to Electron, which refuses it. Chrome lets the person go on anyway, under **Advanced**, with **Proceed to the site (unsafe)**, unless the site uses HTTP Strict Transport Security (HSTS), and then marks the page **Not secure** in red. People reach such sites on purpose: a router's or a printer's page, a server on their own network with a certificate they made, a staging site. With no way past it, the J3 Browser was the one browser that could not open them.

The desktop's tabs are the bots' too. A certificate error is the browser's one sign that the site may be someone else's; a bot cannot judge whether the person expects it, and a page past the error can then read what the bot types, a login it fills among it.

Electron gives each certificate error to the app (`certificate-error`, which answers `callback(true)` to let it through), but not Chromium's word on whether it may be gone past: the HSTS flag Chromium passes as `strict_enforcement` is dropped (**Read** in Electron's `shell/browser/api/electron_api_app.cc`, `App::AllowCertificateError`). Electron keeps no decision either: its `SSLHostStateDelegate` is null, so every request with the error asks again (**Read** in `shell/browser/electron_browser_context.cc`).

## Decision

**The person may go past a certificate error on the desktop's browser, as in Chrome, unless the site uses HSTS; a bot never does, and a page that came past one loads again, failing, as a bot comes on its tab.**

- **What the person sees.** The failed page has **Back to safety** and **Advanced**. Advanced says why the certificate is not trusted, with Chromium's error and the address, and offers **Proceed to the site (unsafe)**. For a site that uses HSTS it says why it cannot be visited now, and offers nothing. While a bot is on the tab, it says bots never go past this warning and that another tab can.
- **What going past lets through.** The certificate, with its error, for the site's host, in that tab's partition (the shared tabs, or one private tab), until the app quits: a request of a site's page or frame with that certificate and that error is let through; another certificate, or another error, fails and asks again, as Chromium keys the person's decision. The page that came past shows **Not secure** in red, and the site info says the connection is not secure, with **Turn on warnings**, which forgets the certificates let through for the site and loads the page again.
- **HSTS, without the flag.** As a certificate error fails, the app asks Chromium whether the host is one it reaches over HTTPS alone: a plain `http:` request to it, asked of the cache alone (`only-if-cached`, no cookies). Chromium sends such a request for an HSTS host, its preload list included, on to `https:` by a redirect of its own that says `Non-Authoritative-Reason: HSTS`, before it looks in its cache; any other ends in the cache. Nothing goes on the network (**Read** in Chromium's `net/url_request/url_request_http_job.cc`, `URLRequestHttpJob::Create`). Until it knows, nothing is offered.
- **Never a bot's.** A certificate is let through only for a tab no bot is on (decision 0112). As a bot comes on a tab whose page is on a site the person went past an error for, the page loads again before the bot's first page work, and fails for it; the bot sees the failed page, as for any site it cannot trust. The server's browser never lets one through.

## Costs

- **Until the app quits, not a week.** Chrome keeps the decision for a week; the app keeps none on disk, so the person goes past it again after a restart.
- **A site, not a page.** Every page of a host whose certificate the person let through shows **Not secure** in red, even if its certificate became trusted since, until the app quits or the person turns warnings on.
- **A bot loses the page.** A bot that comes on such a tab finds it failed, and has to ask the person to open the site in another tab or to take the tab back.

## Rejected

- **Only the way back, as before.** It keeps the person from sites they mean to reach, which every other browser opens.
- **Letting a bot go on where the person did.** The person judged the site for themselves, in front of the page; a bot that comes later cannot see what they saw, and would type into a page that may not be the site.
- **Offering the way past for every site.** An HSTS site asked never to be reached without a trusted certificate; Chrome holds it to that, and so does the app.
- **Asking Chromium's HSTS state another way.** Electron exposes no query of it, and a probe that goes on the network would tell the site's network that the person is there.
