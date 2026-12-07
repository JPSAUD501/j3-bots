# 0159: The reading list is the server's, and only the person's

**Status:** Accepted for 0.26.

## Context

Chrome keeps a reading list beside the bookmarks: pages to read later, read or not yet, in its side panel. J3 Browser had bookmarks ([0113](0113-the-persons-bookmarks-are-the-servers-and-a-bot-adds-only-to-its-own-folder.md)) and no such list. Like a bookmark, a page kept for later is wanted on whichever computer the person reads next.

## Decision

**The server keeps the reading list, as it keeps the bookmarks, and only the person's clients change it: no bot tool reads or writes it.**

- **A page once.** Each page is an `http` or `https` address, at most once, with the title it had when it was added, when it was added, and when it was marked read, or not yet. Adding a page already there makes it that one: to read again, under the new title, first again. The list keeps at most 1,000 pages (`MAX_READING_LIST`).
- **The person's commands.** `readingList.add`, `readingList.mark` (read, or to read again) and `readingList.delete`, each a command with an id, so a retry applies it once. `readingList.subscribe` streams the whole list, the last added first, again after each change. The roster snapshot's `readingList: true` says the server has it, so a newer client shows none on an older server and asks it nothing.
- **No bot tool.** A bot keeps what it finds for the person in its bookmarks folder. The reading list is the person's queue of their own reading; a page telling a bot to fill it or empty it would be content, not the person's word.

## Consequences

- **Every desktop shows the same list,** in its browser's side panel, and a page read on one is read on all of them.
- **The server is the only copy.** With it out of reach, the side panel has nothing to show; the backup and the move to another server carry the list with the rest of the database.
- **The phone and the web do not show it yet.** The client runtime reads it on every client; only the desktop's browser draws it.

## Rejected

- **The list in each desktop's files,** as the history. The next computer would not have it.
- **Reading list pages as bookmarks in a folder.** A bookmark has no read state, and the bots read every bookmark: the list would become theirs too.
