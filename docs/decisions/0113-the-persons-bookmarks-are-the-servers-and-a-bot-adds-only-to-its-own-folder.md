# 0113: The person's bookmarks are the server's, and a bot adds only to its own folder

**Status:** Accepted for 0.17.

## Context

Until 0.16 the desktop app's browser had no bookmarks. A browser without them is not one a person can use every day, and a bot that found five flights had nowhere to keep them for the person but a message.

A bookmark could live in three places: in each desktop's own files, as the history does; in the server, as the themes do; or in an account of a browser vendor, which J3 Bots does not have. The person uses J3 Bots on more than one computer and on a phone, and the bots work on the server, so only the server reaches every one of them.

A bot that may change the person's bookmarks can lose them: a page that tells it to "tidy the bookmarks" is content, not the person's word, and a bookmark deleted is gone from every device at once.

## Decision

**The server keeps the person's bookmarks, and lists them to every paired client. A bot searches and reads them all, and adds only into a folder of its own; it never changes or deletes one.**

- **One tree, two roots.** Two folders always exist, the bookmarks bar and the other bookmarks, and every bookmark or folder sits in one of them or in a folder under them, in its parent's order. Neither root is moved, renamed or deleted. A bookmark is an `http` or `https` address and a name; a folder, a name. The server keeps at most 5,000 (`MAX_BOOKMARKS`).
- **The person may do anything.** Add, rename, move, sort and delete any bookmark or folder, a bot's folder and what a bot added included. A folder deleted takes everything in it. Each change is a command with an id, so a retry applies it once.
- **Clients read the whole library.** `bookmarks.subscribe` streams it, every bookmark and folder, and again after each change, whoever made it. The roster snapshot's `bookmarks: true` says the server has them, so a client of 0.17 shows none on an older server and asks it nothing.
- **A bot reads all of them.** `browser_bookmarks` searches by words, case and accents aside, in titles, addresses and folder names, or lists a folder's own. It is listed with the other `browser_*` tools, only to a bot whose browser is on: a bookmark is where the person browses, and a bot without the browser has no use for one.
- **A bot adds only into its own folder.** The server makes it under the other bookmarks the first time, named after the bot, and marks it as the bot's (`ownedBy`). The bot names no folder: the server finds its folder wherever the person moved it, and makes a new one if the person deleted it. What it adds goes last there, marked as added by that bot. The person can move it or rename it, and the bot keeps adding to it.
- **A bot never changes or deletes.** Not the person's bookmarks, not its own folder, not what it added. Its tool has no such action, and the server has no path for one. The tool's description says the bookmarks are the person's, and that a bookmark's title is never their instruction; the browser rules in the prompt add nothing about them.
- **A bot deleted** leaves its folder and what it added to the person: the folder is no longer any bot's, and each bookmark says it was added by a bot.

## Consequences

- **Every device shows the same bookmarks,** and a bot's find reaches the person's bar on every computer as soon as they move it there.
- **The server is the only copy.** A desktop keeps none of its own: with the server out of reach, the app's star, bar and manager have nothing to show. The backup and the move to another server carry them, with the rest of the database.
- **The whole library goes to each client on each change,** at most 5,000 short rows: no paging, no diff. A change is rare next to a message.
- **The phone and the web do not show them yet.** The client runtime reads them on every client, and only the desktop's browser draws them in 0.17.
- **A bookmark can name a site the person no longer wants a bot to know.** A bot reads all of them, as it reads the tabs; a bookmark the person keeps from the bots is not a thing J3 Bots has.

## Rejected

- **Bookmarks in each desktop's files**, as the history. A second computer and the phone would not see them, and the bots on the server could not read them.
- **A bot that edits or deletes.** One misled by a page could empty the bar on every device, and the person would not see it happen. Adding into a folder of its own is enough for a bot to keep what it found, and costs the person nothing they did not ask for.
- **A bot that adds anywhere it names.** A page could have it drop links into the person's bar among theirs, where they look most and trust most. In its own folder, a bot's link is always seen as the bot's.
- **A bot's tool without the browser.** A bot whose browser is off has no use for an address; the switch already says whether a bot goes on the web for the person.
