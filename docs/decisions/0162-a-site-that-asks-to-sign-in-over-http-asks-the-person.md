# 0162: A site that asks to sign in over HTTP asks the person, and never a bot

**Status:** Accepted for 0.26. Builds on [0114](0114-the-persons-logins-are-secrets-saved-for-them.md), whose logins it offers and saves, and on [0112](0112-j3s-browsers-say-what-they-are.md), whose bots it keeps out of it.

## Context

Some sites ask for a user name and password over HTTP itself, with a `401` and `WWW-Authenticate` (Basic or Digest), rather than in a form of their page: a router's or a printer's page, a file share, a staging site, an intranet. A proxy can ask the same way (`407`). Chrome answers with its "Sign in" dialog, offers the login it saved for the site, and offers to save the one typed.

Until 0.26 the desktop's browser left the request to Electron, which cancels it when the app does not answer: the site's refusal showed, and nothing could sign in. Electron gives the request to the app (`login` on the tab, with the address, the realm, whether it is a proxy and whether it is the first try, and a callback that takes the user name and password, or nothing to cancel) (**Read** in Electron 44's `web-contents` documentation).

The desktop's tabs are the bots' too. A login typed or filled into a page's field is one a bot on the tab can read; one given to this request never reaches the page. Chromium keeps what the site takes for the partition until the app quits, and sends it again to that site without asking (**Assumed** from Chromium's HTTP authentication cache, which Electron keeps per network context).

## Decision

**The desktop's browser asks the person for a site's or a proxy's sign-in over HTTP, under the toolbar, as Chrome's dialog does, offers the logins they saved for the site without the window's page holding a password, and offers to save the one the site took. A request a bot led is cancelled, and the bot sees the site's refusal.**

- **What the person sees.** A strip under the toolbar: **Sign in to** the site, with its host and port, or the proxy's; that the connection to the site is not private, for plain `http:` away from this computer, as Chrome says it; a field for the user name and one for the password; **Cancel** and **Sign in**. A wrong login is asked for again, as Chrome does. Cancel, Escape or the page going elsewhere leaves the site to show its refusal.
- **The person's saved logins.** For a site, `https:` or `http:` on this computer, the strip offers each login of the person's saved for its exact origin, by name; the one picked is sent to the site by the server, which checks the site the tab asks for against the login, and has the app answer with it. The password never comes to the window's page, as for a fill (0114). A proxy is offered none.
- **Saving what was typed.** When the page the site sent after a login the person typed is not another refusal, the strip offers to save it, as for a form's login: compared with the saved ones first, and saved for the person alone, under the site's origin.
- **Never a bot's.** A request is shown only when no bot is on the tab, or the person used the page after a bot last drove it: what the person led. Any other is cancelled at once, and the bot sees the site's `401` page. A request from a page's resource of another site, not a navigation, is cancelled too, as Chrome asks nothing for it. The server's browser, with no one at it, shows the refusal as before (**Assumed**: headless Chrome has no dialog to ask with).
- **What the bots get.** A login the site took is Chromium's for the partition until the app quits, as the site's cookies are: a bot's next request to that site, in the shared tabs, is signed in. A private tab's goes with it.

## Costs

- **The person signs in for the bots.** A bot that meets a site's sign-in asks the person with its help card; the person signs in in a tab of theirs, and the bot is let in from then on, until the app quits.
- **Signed out with everything, not a site.** Signing out of a site, in the site info or the site settings, leaves its HTTP login: Electron clears Chromium's HTTP authentication cache only for the whole partition. Signing out of everything, as a revoked device does, clears it with the cookies (**Read** in Chromium 152.0.7977.169's `BrowsingDataRemoverImpl`, which clears it with them), and so does quitting the app.
- **By name.** The strip names the saved logins by their names, not their user names, which the server would have to read for a site the tab has not loaded yet.

## Rejected

- **Leaving it cancelled, as before.** Such sites could not be used at all.
- **Asking the person on a bot's request.** It would put a prompt for the person's password in front of them that a page a bot reached chose to show, and leave the bot's work hanging until they answer.
- **Filling the saved password into the strip's field.** The window's page would hold it, which no fill does (0114).
