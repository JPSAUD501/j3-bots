# 0185: A bot's request for help is done in its own tab

**Status:** Accepted for 0.28. Amends [0112](0112-j3s-browsers-say-what-they-are.md), [0125](0125-the-browser-is-its-own-window-and-its-way-in-is-in-the-sidebar.md) and [0145](0145-a-page-that-asks-for-a-passkey-is-seen-and-never-left-hanging.md): a sign-in a bot asks for no longer opens a new tab of the person's own when the bot's tab runs in the desktop app.

## Context

Since 0.17 a sign-in a bot asked for (`request_browser_help`, reason `login`) opened, in the desktop app, the bot's page in a new tab of the person's own ([0112](0112-j3s-browsers-say-what-they-are.md)). No bot was on that tab, so its pages said truthfully that no automation drove them, and the shared sign-ins carried the session back to the bot's tab.

In use, that put the person somewhere else. **Open browser** left them in a tab that was not the one the bot worked in. They did not see the bot carry on after **Done**, the new tab stayed open, and the bot's tab could still show the sign-in page it had stopped on. A card for a tab in the server's browser kept only the site's host name, so the person's tab opened at the site's first page rather than the page the bot was on.

The rule of 0112 stays: a tab says it is under automation only when a bot may drive it, and never otherwise. What changes is how the bot's own tab can say no truthfully.

## Decision

**While a bot's request for help waits, its tab is the person's: no bot works in it, and its pages say no automation drives them. On the desktop, Open browser shows that tab. A sign-in or a passkey for a tab the app does not run opens a tab of the person's own at the page the bot was on.**

- **The tab waits for the person.** From the moment a `browser-help` card is written until it closes (answered, expired or its tab gone), the server refuses every bot's work in its tab: the `browser_*` tools that read or act on it, a batch, closing it, and the server's fill of a saved login or address there. Not only the bot that asked is kept out: the server already stops the turn that asked, but another wake could start a turn of that bot, and another bot can be on the same tab. A refusal tells the bot the person is doing the step it asked for, that no bot uses the tab until they answer, and to work in another tab meanwhile. A fill is refused as `held`, as for a tab the person holds.
- **Its pages say no automation drives them.** The server tells the tab's host it is not automated while the card waits (`tab.automation`), whoever was on it, and tells it again as the card closes, when a bot on it makes it say so again before its next work ([0112](0112-j3s-browsers-say-what-they-are.md)). The host lifts `Emulation.setAutomationOverride` on the page already loaded: `navigator.webdriver` reads false there at once, and true again once restored (**Verified** on Electron 44.10.1 by `browserHost.test.ts`, as 0112 records). The page is not reloaded.
- **The server's word is the cards'.** `BrowserHelp` reads the open cards and gives the browser their tabs, as a whole: after each card closes, before the wake that close records can start a turn, and on every pass of its watcher, which a new card nudges once it is written. After a restart the first pass gives them again.
- **Open browser on the desktop.** When the bot's tab runs in this app, the card shows that tab in front in the browser's window (`show`), for every reason, as **See** does. The person signs in there, presses **Done**, and sees the bot carry on in the same tab. Nothing is left open.
- **A tab the app does not run.** For a sign-in or a passkey whose tab runs elsewhere (in the server's browser, or another computer's app), the card opens a new tab of the person's own at the page the bot was on, and the shared sign-ins carry the session over ([0145](0145-a-page-that-asks-for-a-passkey-is-seen-and-never-left-hanging.md)). The card keeps that page (`page`): an `http:` or `https:` address of at most 2,048 characters, without a user name or password in it. A card from before 0.28 has none and opens the site's first page, as before. Any other step there is done in the viewer, over the bot's conversation.
- **The web and the phone** open the viewer on the bot's tab, as before.

## Costs

- **A page loaded while the bot drove it read `navigator.webdriver` as true then.** A site that judged the page as it loaded keeps that reading; the override changes what the page reads from then on, not what it read (**Assumed**: how each site scores a sign-in is its own). The person can reload the page, which then loads with no automation. J3 Bots does not reload it for them: a reload could lose a code or a step the page was on.
- **A bot that wants the tab waits for the person.** While a card waits, every bot's work in that tab is refused, also a bot that had nothing to do with the request. It can open another tab.
- **The server's browser still says it is automated.** It is headless Chrome under automation, which no card changes ([0112](0112-j3s-browsers-say-what-they-are.md)). A person who answers a card through the viewer of a server tab does it in a page that says so.

## Rejected

- **A new tab of the person's own, as 0.17 to 0.27 did.** It kept the claim true at the cost of putting the person in the wrong tab, leaving a tab behind and hiding the bot's progress.
- **Reloading the bot's tab as the person opens it.** It would show the site a load with no automation, but a sign-in that sent a code, or a page partway through a step, would start over.
- **Keeping only the bot that asked out of the tab.** Another bot on the tab would still drive it while it said no automation did.
