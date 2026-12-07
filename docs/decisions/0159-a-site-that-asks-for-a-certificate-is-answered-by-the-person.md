# 0159: A site that asks for a certificate is answered by the person

**Status:** Accepted for 0.26. Builds on [0115](0115-what-a-page-may-have-and-never-while-a-bot-drives-it.md), whose prompts under the toolbar it uses, and follows [0145](0145-a-page-that-asks-for-a-passkey-is-seen-and-never-left-hanging.md) in asking the person on a bot's tab too.

## Context

Some sites identify a person by a certificate of theirs instead of, or besides, a password: a company's intranet or VPN portal, a government's services, a lab's devices. During the TLS handshake the site asks for one, and Chrome shows a picker of the person's certificates that fit, with the one to send, or none.

Electron gives the request to the app (`select-client-certificate`, with the certificates that fit and a callback). Left to Electron, it sends the first certificate in the list, without asking (**Read** in Electron 44's `app` documentation). Called with none, the callback sends none (**Read** in Electron 44's `shell/browser/api/electron_api_app.cc`, `OnClientCertificateSelected`).

Chromium keeps the answer, a certificate or none, for the site's host and port, in the partition's network session, until the app quits; the next request to that site sends it without asking (**Read** in Chromium 152.0.7977.169's `net/http/http_network_transaction.cc`, `RestartWithCertificate`). Electron offers no way to clear it.

The desktop's tabs are the bots' too ([0112](0112-j3s-browsers-say-what-they-are.md)). Every other prompt is dismissed as a bot comes on a tab, and nothing is asked while it is on. A certificate request dismissed would send none, which Chromium then keeps for the site: the person could not sign in to it with their certificate until the app quits.

## Decision

**A site's request for a certificate is shown to the person, as Chrome's picker, under the toolbar, on any tab, a bot's included. What they choose, or none, holds for the site's host and port in that partition until the app quits, as Chromium keeps it.**

- **What the person sees.** The site, that it asks for a certificate to identify them, and each certificate that fits: whom it names, who issued it and when it expires. The first is chosen, as in Chrome's picker. **Send** sends the one chosen. **Cancel** sends none, and that holds for the site too.
- **On a bot's tab.** The prompt waits for the person, and stays as a bot comes on. A bot cannot answer it. The tab's page waits meanwhile, as for any site still loading.
- **What does not hold.** A prompt the page leaves behind, as the tab goes to a new document or closes, sends none to a request that is already gone, and nothing is kept.
- **What a bot gets.** A certificate the person sent for a site is the partition's, like a sign-in: a bot's request to that site in the shared tabs sends it, until the app quits. A private tab's goes with it.
- **The server's browser** has no certificate of the person's, and sends none.

## Costs

- **No way to take it back before a restart.** Chromium keeps the answer, and Electron cannot clear it: a certificate sent by mistake, or none, holds for the site until the app quits. The site settings do not list it.
- **A bot uses what the person sent.** The certificate identifies the person to the site, for the bots in the shared tabs too, as a sign-in does.

## Rejected

- **Electron's default, the first certificate.** It tells the site who the person is without asking them, the one thing Chrome never does.
- **Dismissing the prompt as a bot comes on, like the others.** It sends none, which Chromium keeps for the site until the app quits.
- **Refusing a bot's tab any certificate.** What Chromium keeps is the partition's, not the tab's: a none sent for a bot's tab would refuse the person's own tabs the site, and a certificate the person sent in their own tab is sent for a bot's without asking anyway.
