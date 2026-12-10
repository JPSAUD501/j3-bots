# 0125: The browser is its own window, and its way in is in the sidebar

**Status:** Accepted for 0.19. Amends [0110](0110-j3-bots-runs-its-own-browsers-and-the-engines-is-off.md): the desktop app's browser is no longer shown beside the conversation. Amends [0112](0112-j3s-browsers-say-what-they-are.md): a sign-in for a bot opens in the browser's window. Amended by [0185](0185-a-bots-request-for-help-is-done-in-its-own-tab.md) for 0.28: a bot's request for help shows the bot's tab there. Amended by [0142](0142-the-desktops-browser-has-windows-each-with-its-own-tabs.md) for 0.21: the browser has as many windows as the person opens, each with its own tabs.

## Context

Since 0.16 the desktop app's browser opened beside the conversation, in a panel of the main window, and a tab could be sent to a window of the browser's own and back. 0.17 added dragging tabs between the two, and folded the roster while the panel was open to give the page room. On the web, a wide window opened the bot's browser in the same place, beside the conversation. In both, the way in was a globe in the conversation's header.

The owner found the panel a poor experience and asked for two things: the browser always opens as a window of its own, and the button that opens it leaves the bot's area for the sidebar, by Settings.

Two places for the same tabs had cost more than they gave. Each tab lived in one of them, so the strip, the tab search, the tab's menu, the restored session and the shortcuts each had to say which place, a drag had to cross two pages and two windows, Wayland could not tell where the other strip was, the panel needed its own Escape rules, a divider and a slide that waited for stills, and a conversation got narrower whenever someone browsed. A browser is a window on every computer the person has used; a browser that is half of another app's window is not what they expect.

## Decision

**In the desktop app the browser is always a window of its own. On the web the bot's browser covers the whole window, never a part of it beside the conversation. The way into it is a globe in the sidebar, just above Settings, and in Android's roster header; no conversation carries one.**

### The desktop app

- **One window, one strip.** The tabs have one order, one tab in front and one list of closed tabs (`strip.ts`, which replaces `places.ts`). There is no panel, no dragging a tab between places, no `Ctrl+Shift+D`, no move in the tab's menu and no automatic folding of the roster, and its setting is gone.
- **Every way in leads to the window.** The globe opens it, or brings it forward where it is open (`openWindow`); **See**, on a bot's card, **Open browser** on a bot's request for help, and a notification or quick access that names a tab of this computer's, bring that tab to the front there (`show`); a link from a conversation, the browser's shortcuts and a sign-in for a bot whose tab runs elsewhere, from quick access too, open a new tab there (`open`), without bringing J3 Bots' window up for it. A tab of the last run never takes the front from one shown while the last run's tabs come back, as a link the app was launched with. **Ask about this** goes the other way: it brings J3 Bots' window forward on the bot's conversation, the page in the draft.
- **The window keeps its tabs as it closes.** They stay on the shelf, where the bots go on using them, and the globe opens the window again on them. Once the last tab is closed, the window closes. It opens again where it was and as large, after a restart too (`browserWindow` in the app's settings).
- **The globe's dot counts this computer's tabs.** A bot on a tab the window cannot show, one the server's browser holds, does not mark the globe that opens the window. Its right-click menu, which offered to open the window, now offers a new tab and a new private window ([0169](0169-private-browsing-is-a-window-as-in-chrome.md)), as a browser's icon does in a dock.

### The web and Android

- **The web** opens the bot's browser over the whole window at every width: the viewer from a tablet's width up, fading in, with its × back to the conversation, and the phone's live view below it. The globe in the sidebar shows only while a bot is on a tab, since the web has no browser of the person's own to open, and opens the selected bot's tab when it browses, else the first one's.
- **Android** keeps its live view on the whole screen. Its globe moves from the conversation's header to the roster's header, beside Settings, since the roster is Android's sidebar: the same place the owner asked for, and the one screen that is always a tap away. It shows while a bot is on a tab, and opens the selected bot's tab, else the one that most needs the person, one waiting for them first.

## Consequences

- The main window's page carries less: the panel, its divider and the code that moved tabs between places are gone, and the app window's first load is about 4 KiB smaller (gzipped), so its budget goes down.
- A conversation never narrows for the browser, and the roster stays as the person left it.
- The person sees the conversation and the page side by side only by placing the two windows so, as with any other browser.
- A desktop app put back to 0.18.0 shows the panel again and ignores the window's kept place; a 0.18.0 server's web client, the panel's place on the web.
- On the web at a tablet's width the live view now covers the roster too, as below it.

## Alternatives considered

- **Keep the panel, as a choice in Settings.** It keeps both places and everything they cost, for a layout the owner asked to remove.
- **Keep the globe in the conversation's header and open the window from it.** A conversation is the bot's; the browser is the person's and every bot's, which is what the sidebar holds: Search, Settings, the way to everything that is not one conversation.
- **On the web, a viewer beside the conversation at a wide width.** It is the panel again, and what the owner asked to remove.
- **On Android, a way in only from a conversation.** The browser is every bot's, not one conversation's, and the roster is the one screen always a tap away.
