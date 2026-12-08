# 0173: A tab comes back with its pages to go back to

**Status:** Accepted for 0.26. Amends [0142](0142-the-desktops-browser-has-windows-each-with-its-own-tabs.md): its one list of closed tabs holds groups and windows too.

## Context

A tab of the desktop's browser opened again with `Ctrl+Shift+T`, duplicated, or brought back after a restart came back as its address alone: Back did nothing, the page opened at its top, a closed group came back as loose tabs, and a closed window could not be opened again from the browser. Chrome brings each back whole, and the person expects it of a browser.

## Decision

**A tab closed, duplicated or kept across a restart keeps its pages to go back and forward to, each with Chromium's own state of it, and takes them as its first load. What was closed is a list of tabs, groups and windows, the last 25, as Chrome's tab restore keeps.**

- **The pages are Chromium's.** Electron's `navigationHistory` gives each entry's address, title and `pageState`, Chromium's encoded state of the page: its scroll, its form fields' values (never a password field's), the same state Chrome writes to its own session file. The app keeps the page shown and at most six on each side, as Chromium's `gMaxPersistNavigationCount`, and leaves out a state over 64 KiB (**Read** in Chromium at `d23a86d7`).
- **Only before the first load.** `navigationHistory.restore` refuses a view that has loaded a page (**Read** in Electron 44's source), so a tab given pages takes them in place of its first `about:blank`, and its debugger attaches once that first page has committed.
- **Written where the tabs already are.** `browser-session.json` keeps each shared tab's pages and the closed tabs and groups. A private tab's pages are never kept: what was closed in a private window opens again only in one, by its address, and goes with the last of them ([0169](0169-private-browsing-is-a-window-as-in-chrome.md)).
- **A window closed is still the shelf's.** Closing a window keeps its tabs, as 0142 set, so opening it again shows it; it is in the list while it holds a shared tab and has not opened again, and a restart does not keep it.
- **Starting fresh keeps the last run whole.** With Chrome's "On startup" set to a new tab or to pages of the person's, the last run's windows are not opened but kept first in the list, each with its tabs under their refs, as the session file had them. Opened again, they come back as a restart brings them, so the server takes back the tabs it parked rather than keep them beside new ones.

## Costs

- **The session file holds what fields held.** Words the person typed into a page's form, short of a password, are on disk in the app's data folder, as Chrome keeps them in its own session.
- **A state from another Chromium may not read.** A state Chromium does not take brings the pages back without their states: the page opens at its top.

## Rejected

- **Reloading each page of the history.** It would load every page anew and lose the scroll and the forms.
- **Keeping only addresses.** Back would work, but a page would always open at its top, and the restore would not be Chrome's.
