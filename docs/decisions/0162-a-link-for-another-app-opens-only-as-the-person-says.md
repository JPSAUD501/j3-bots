# 0162: A link for another app opens only as the person says, and files stay out of the tabs

**Status:** Accepted for 0.26. Amends [0115](0115-what-a-page-may-have-and-never-while-a-bot-drives-it.md) (a page may now ask to open a link in another app, which it never could).

## Context

Until now the desktop's browser refused every link that is not a web page. A `mailto:` link, a meeting's `zoommtg:` link or a chat app's `ms-teams:` link did nothing, where Chrome offers to open it in the app the system names. The person expects that from a browser. A link for another app hands something to a program outside the browser, though. A bot's page must never do that, and a bot must never read the machine's files. Every tab but a private one is shared with the bots: they see it and may act on it ([Security: the desktop's browser](../architecture/security.md#the-desktops-browser)).

Chrome also opens a file of the machine (`file://`) in a tab, and Ctrl+O picks one.

## Decision

**A page may ask to open a link in another app. It opens only on the person's own use of the page, after they say so, as in Chrome. A bot's link opens nothing, whatever the person allowed. Files still never open in a tab.**

- **The page stays.** A frame of a tab may start for a link of another app, which shows no page. Electron then asks the session for `openExternal` before it hands the link to the system. That holds for a click or a script, and in the top frame or one inside it. The page stays where it was. A granted ask reaches the system's opener (`xdg-open` on Linux), and a refused one opens nothing. All of this is **Verified** on Electron 44.10.1 under Xvfb, with a stand-in `xdg-open` that only logged its arguments.
- **Only the person's own use, once per use.** The ask is answered only when the person used the page or the tab just before and no bot's hand was on it since (`personLed`). Each use opens one link at most, as Chrome lets a page ask once per gesture (`g_accept_requests` in `external_protocol_handler.cc`, **Read** at Chromium b39e1e15).
- **Never while a bot is on the tab.** Neither the bot's own click nor its `goto` opens anything, even with "always" set for the site. That covers both a bot that is on the tab (decision 0112) and a press of the bot's that is on its way. A prompt waiting when a bot comes on is dismissed, and an answer given after one came on opens nothing.
- **The person is asked over the page.** The question is Chrome's dialog, "Open Zoom?", with Cancel focused first. It does not come as a strip under the toolbar: a link opens a program, which is a step the person takes, not a permission the site keeps.
- **"Always" for a secure site.** A secure site, `https:` or a loopback `http:` one (the origins Chromium counts as potentially trustworthy, as Chrome requires), may be told to open links of that scheme without asking. The choice is kept per origin and scheme with the site's other decisions (`browser-sites.json`), at most 32 schemes per site. A private tab keeps it in memory. Site settings and the site's info list each such scheme with "Ask first", and Reset permissions forgets them.
- **What never opens.** Some schemes are never handed over:
  - Chrome's refused schemes, `file:`, `javascript:`, `shell:` and `view-source:` among them (`kDeniedSchemes`, **Read** at Chromium b39e1e15);
  - a scheme of one letter, which is a drive on Windows;
  - the browser's own schemes;
  - a scheme with no app on the system;
  - a scheme this app opens itself, which would come straight back.

  `mailto:` opens without asking, as in Chrome, but still only on the person's own use. A frame of another site than the page's asks nothing.
- **Files stay out of every tab, and Ctrl+O opens nothing.** A file shown in a shared tab could be read by any bot with the browser, through the same page reads and pictures it has of every tab. A file the person opens there would be a file the bots can read. Opening files only where the person asks is not enough. They would need a kind of tab the server never sees, presented as the person's alone, and that is a design of its own. Until then, `file:` stays refused for every frame, as before.

## Costs

- **A link from an embedded frame of another site does nothing.** Chrome asks for it, naming the frame's site. Here the page's own site is the only one the person is asked about.
- **No file viewing.** A downloaded HTML or a local document opens in the system's apps, not in the browser.
- **The system is asked for the app's name as the person clicks.** On Linux that is `xdg-mime` and `xdg-settings`, run synchronously by Electron. It is asked only for the person's own use.

## Rejected

- **A strip under the toolbar, as a site's permissions are asked.** Opening a program is a one-off action, and Chrome asks it as a dialog. A strip would stay while the person reads the page and could be answered later, out of context.
- **Files only on the person's own navigation.** It keeps a bot from opening one, but not from reading one the person opened, since every shared tab is the bots'.
- **Opening the link with `shell.openExternal` from the main process.** Electron's own `openExternal` request already carries the link and its frame, after the page's navigation was held. Granting it lets Electron hand it over the way it would anyway.
