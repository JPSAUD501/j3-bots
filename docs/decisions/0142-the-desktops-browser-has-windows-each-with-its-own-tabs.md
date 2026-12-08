# 0142: The desktop's browser has windows, each with its own tabs

**Status:** Accepted for 0.21. Amends [0125](0125-the-browser-is-its-own-window-and-its-way-in-is-in-the-sidebar.md): its one window with one strip becomes as many windows as the person opens, each with a strip of its own, and what it said of the window closing holds for each shared one. Amended by [0169](0169-private-browsing-is-a-window-as-in-chrome.md): a window is shared or private, and a private one closes with its tabs. Amended by [0173](0173-a-tab-comes-back-with-its-pages-to-go-back-to.md): the closed list holds groups and windows too, and each tab its pages to go back to.

## Context

0125 gave the desktop app's browser a window of its own, with one strip: one order of tabs, one tab in front. That ended the two places a tab could be, the panel and the window, which had cost more than they gave.

The owner asked for the browser to work as Chrome does with windows: more than one, each with its own tabs, and a tab moved from one to another. This is not 0125's two places back. Every window is the same kind of place, and none is part of another app's window. Chrome, Firefox and Edge all work this way, and the person expects it of a browser.

The tabs are still the bots' as much as the person's. A bot opens tabs, works in them while no window shows them, and is seen on them in the strip. So a window can't be the only thing that keeps its tabs alive, and a bot's new tab needs a window to go to.

## Decision

**The desktop's browser has as many windows as the person opens, each with its own tabs in order and its own tab in front. A tab is in one window at a time, and the person can move it to another. Closing a window keeps its tabs open, as 0125 kept the one window's.**

- **One strip, many windows.** `strip.ts` keeps every window: its tabs in order and the tab in front. It also keeps the order the windows were last used in, and one list of what was closed for the whole browser, as Chrome has: tabs, groups and windows, the last 25. It knows a window by an id (`BrowserWindowId`) and nothing of Electron's. A window with no tab left is forgotten.
- **Where a tab goes.**
  - A tab the person opens goes in the window they asked from. When they ask from the main window, quick access or a link, it goes in the window used last.
  - A tab a page opens goes beside its opener, in the opener's window.
  - A bot's new tab goes to the window used last, or to a new window if there is none.
- **Opening, closing and moving.**
  - **New window** (in the browser's menu, Ctrl/⌘+N) opens a window with a new tab.
  - Ctrl/⌘+Shift+W closes the window the person is in.
  - **Move tab to new window**, in a tab's menu, gives the tab a window of its own. It is offered when the tab's window has another tab.
  - **Dragging a tab off the strip** tears it off, as in Chrome, with the tabs selected with it, or a group dragged by its chip. Once the pointer leaves the strip by more than 15 px up or down, or leaves the window at a side, the tabs get a window of their own that follows the pointer. If they were every tab of the window, the window itself follows. Over the strip of another window of their kind, or of their own, they go into it at once, where the pointer is, the others making room, and follow the pointer along it; dragged out again, they get a window that follows the pointer again. Let go in a strip, they stay where they are drawn. Let go anywhere else, they keep the window they are in. Escape puts them back where they were.
- **A window closed keeps its tabs.** The tabs stay on the shelf, where the bots go on using them, and the window is kept with them. Showing one of its tabs opens the window again: **See**, a notification, or a bot's tab the person picks. The globe and J3 Browser behave the same way:
  - with a window open, they bring forward the window used last;
  - with none open, they open every kept window, the one used last on top;
  - with no tabs at all, they open a window on a new tab.

  A window whose last tab closes or moves away closes.
- **Each window keeps its place.** A window reopens where it was and at its size. After a restart, the session file keeps each window's place next to its tabs. A new window opens where the last browser window closed (`browserWindow` in the app's settings), 32 px down and to the right of the window used last when one is open.
- **The server sees tabs, not windows.** The windows exist only in the desktop app and its pages. The server and the bots know tabs, as before. Nothing about windows crosses the protocol, so no migration is needed. A private window's tabs stay in private windows ([0169](0169-private-browsing-is-a-window-as-in-chrome.md)), and the session never keeps them.
- **The tabs reach the top of the screen.** When a window fills its screen, maximized or full screen, its tabs reach the screen's top edge, as Chrome's do. A throw of the pointer to the top lands on a tab, not on a strip of empty frame above it.

## Consequences

- On Wayland the app can neither know nor set where its windows are. There, a tab dragged off the strip gets its window only when it is let go, where the desktop puts it. It can be dropped back into its own strip, but not into another window's, and a window's only tab does not take the window along. The same holds for a window in full screen.

- Electron leaves the pointer with the page that took it, and no other window can take it over. So while the tabs are in another window's strip, the window they were dragged out of stays on the screen until the pointer goes up, back where it was, even with no tab left in it. Chrome does the same on Linux, where hiding that window would lose the pointer, and hides it elsewhere.
- Each window's page reads the whole state: every tab, every window, and which window is its own (`here`). Its strip draws only its own window's tabs, and its tab search lists every window's.
- `browser-session.json` holds windows. A file written by 0.20.0 or earlier, which held one window's tabs, is read as one window. A desktop app put back to 0.20.0 can't read the new file, so it opens none of the last run's tabs. The server still holds the tabs it knew, and the bots open new ones.
- The tab's menu gains **Move tab to new window** and **New tab after this one**, which Chrome's has. The browser's menu gains **New window**.
- The browser keeps its windows apart for the person alone. A bot sees one list of tabs, whatever window each is in, and nothing tells a bot which window the person is looking at.

## Alternatives considered

- **Show a gap in the strip under the pointer, and move the tab in only when it is let go.** The pointer stays with the page that took it, so no other window's page can take the drag over. But the main process can move the tab into the other window as the pointer reaches its strip and tell that window's page where the pointer is, which draws the tab there. The person then sees the tab where it will land and dragged along that strip, as in Chrome.

- **Let the server know the windows.** The bots and the other devices have no use for them. A bot names a tab, not a window, and a window means something only on the screen it is on. Keeping windows in the desktop app needs no protocol change, and an older server is none the wiser.
- **A window per bot.** A bot's tabs would sit apart from the person's and from other bots'. The person would see the tabs sorted by who opened them, which no browser does and which they didn't ask for.
- **Close a window's tabs with it, as Chrome does.** Any bot on those tabs would lose them in the middle of its work. 0125 kept the one window's tabs for that reason, and the same reason holds for each window.
- **Open a closed window again only through a tab.** The globe opening no window when every window is closed would leave the person to find a tab first. Opening them all is what a browser does as it starts again.
