# 0174: Saved tab groups are the server's, as the bookmarks are

**Status:** Accepted for 0.26.

## Context

The desktop app's browser groups tabs as Chrome does, in each of its windows (decision 0142), but a group lived only as long as its tabs: closed, it was gone, and only the recently closed list could bring its tabs back one at a time. Chrome saves a group: it shows on the bookmarks bar, opens again after it was closed, and follows what the open group becomes.

A saved group could live in each desktop's own files, with the browser's session, or in the server, with the bookmarks (decision 0113). The person uses more than one computer, and a saved group is something they keep on purpose, as a bookmark is: what they saved on one computer should be on the bar of the other.

## Decision

**The server keeps the person's saved tab groups and lists them to every paired client. The desktop's browser shows them at the start of its bookmarks bar. The bots neither read nor change them.**

- **What is kept.** A saved group is a name, which may be empty, one of the groups' colors, and its tabs' pages in order: each a web address and a title, as a bookmark is. A private tab, a page of the browser's own and a new tab with no page are not kept. The server keeps at most 200 groups (`MAX_SAVED_TAB_GROUPS`) of at most 100 tabs (`MAX_SAVED_GROUP_TABS`), first saved first.
- **The person saves a group from its editor.** A switch turns saving on or off. Turned on, the server keeps the group as it is, and the open group is linked to the saved one. Turned off, the server forgets it, and the group stays open.
- **While open, the saved copy follows the group.** The browser's window that holds a linked group sends its name, color and pages to the server once they have stayed as they are for a second, and while a tab of it is still loading it waits. Closing the group, or ungrouping it, leaves the saved copy as it was last.
- **The bar opens it again.** A press on a saved group's chip opens its tabs, as a group, at the end of this window, linked to the saved one; if it is open already, in this window or another, the group comes forward there. Its right-click opens it in a window of its own, or moves it to one when it is open, and deletes the saved copy. A saved group is linked to at most one open group at a time.
- **The link is the desktop's.** The open group's link to the saved one is kept with the browser's session (`DesktopTabGroup.saved`), so a group restored after a restart is still saved. A link to a group deleted on another device shows the group as not saved; turning the switch on saves it anew.
- **Each change is a command with an id,** so a retry applies it once. `tabGroups.subscribe` streams every saved group after each change, whoever made it. The roster snapshot's `tabGroups: true` says the server keeps them, so a client of 0.26 asks an older server nothing, and its editor shows no switch.

## Consequences

- **Every desktop shows the same saved groups,** and a group saved on one is on the other's bar at once.
- **The last change wins.** A saved group open on two desktops at once is kept as whichever changed it last; neither merges the other's tabs.
- **The server is the only copy,** as for the bookmarks: with the server out of reach, the bar has no saved groups to show, and a group's switch is gone until it comes back. The backup and the move to another server carry them.
- **A saved group keeps pages, not tabs.** A tab's history, its zoom and its scroll come back with the recently closed list, not with a saved group, which opens each page anew.
- **The phone and the web do not show them.** The client runtime reads them on every client; only the desktop's browser draws them.

## Rejected

- **Saved groups in each desktop's files**, with its session. Another computer would not see them, and the person keeps a saved group to have it wherever they browse.
- **Saved groups as bookmark folders.** A folder is a list of links the bots read and add to; a saved group has a color, opens as a group and follows the open one. Keeping it among the bookmarks would give the bots a way into the person's groups and blur what each is.
- **A bot that reads or saves groups.** A saved group is how the person arranges their own tabs; nothing a bot does needs one, and a bot's tabs are its own.
