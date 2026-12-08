# 0170: The browser has no profiles and no guest window

**Status:** Accepted for 0.26. Keeps [0110](0110-j3-bots-runs-its-own-browsers-and-the-engines-is-off.md) and [0169](0169-private-browsing-is-a-window-as-in-chrome.md) whole: one set of shared sign-ins, and private windows as the only throwaway browsing.

## Context

Chrome lets one computer hold several profiles, each with its own sign-ins, bookmarks, history and extensions, and a Guest window: a throwaway window that sees none of any profile's. Someone who knows Chrome may look for both in J3 Browser.

J3 Bots has one person per server. That person's sign-ins are one jar the server keeps, which every host shares, the desktop's browser and the server's alike, and which the bots browse with (0110). Their bookmarks are the server's, the same on every computer, and their history stays on the computer. The browser's windows sit beside J3 Bots' own window, open and signed in as that person, with every bot.

## Decision

**J3 Browser has no profiles and no guest window. Private windows are its only browsing apart from the person's sign-ins.**

- **No profiles.** A second profile would need its own jar, which the bots would either not see, making it a browser outside J3 Bots, or would see, making it a second person on a server made for one. Its bookmarks would need a second owner on the server. Someone who wants a second identity on the web uses a private window, or another server.
- **No guest window.** A guest window would promise that whoever uses it sees nothing of the person's. It cannot keep that promise as the app is: the address bar's suggestions come from the person's history and shared tabs, and the downloads list is the person's, both for any window. And whoever sits at a guest window is one `Alt+Tab` from J3 Bots' own window, signed in as the person with all their bots, which no browser window can lock. A private window already keeps its pages apart from the person's sign-ins, and from the bots.

## Costs

- **Lending the computer means lending the person's session.** Someone handed the computer should get a private window, knowing that the person's own window is still open beside it.
- **Two people on one computer share one browser.** Each would need a J3 Bots server of their own to have their own sign-ins, bookmarks and bots.

## Rejected

- **A guest window that hides the person's pages and data in its own window only.** Its address bar would still suggest the person's history and tabs, its downloads list would still be theirs, and J3 Bots' window would still be open beside it: a guest window in name only.
- **Profiles as separate jars on one server.** The server, its bots and its bookmarks are one person's; a second jar there splits what the bots can see without a second person to own it.
