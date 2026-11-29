# 0130: A routine runs when a file arrives in a folder the person gave

**Status:** Accepted for 0.19.

## Context

Many chores start with a file: a bank statement downloaded at the end of the month, a scan the printer drops in a folder, an invoice saved from an email, photos copied from a phone. Asking a bot to deal with each one means telling it every time. The owner asked for a trigger a bot sets: when a file arrives in a folder, the routine runs with that file.

Three things make this harder than it sounds.

- **The folder is often not on the server.** When the bots live on this computer, the desktop app runs the server and Downloads is on the same disk. When they live on a server, Downloads is on the computer where the person works, which may be off, asleep or away.
- **A file arrives in pieces.** A browser writes a download under a name of its own (`report.pdf.crdownload`, `.part`, `.download`) and renames it once it is complete. An office suite keeps a lock file (`~$report.docx`) beside a document it has open. A copy from another disk writes the final name from the start and grows until it is done.
- **A folder changes while nobody looks.** A file that arrives while the server is down, or while the desktop app is closed, must still run the routine once it is back, and only once.

## Decision

**A folder watch is a routine's trigger, set by a bot, on a folder the person gave bots in Settings. The server looks at the folder through the computer that has it, and runs the routine once a new file is complete, with a copy of it in the bot's workspace.**

### Which folders

- **The person gives folders; a bot picks among them.** Settings → Folders lists the folders bots may watch, each with its name and the computer it is on. A bot cannot add one, and a routine names a folder by its name, never by a path. That is the whole rule. The server enforces it, and nothing in the bot's prompt asks it to hold back.
- **A folder is given to every bot.** Each use of it is a routine the person sees in the bot's details, which they can pause or delete. Giving one folder to some bots only would be a second list to keep for little gain.
- **Adding one.** In the desktop app, Add folder opens the system's folder picker, and Downloads is offered in one tap. On a server reached from another computer, Add a folder on the server takes a path the server checks: it must exist, be a folder the server can read, and be neither J3 Bots' own data folder nor one that holds it. Android lists folders and removes them; it adds none.
- **Removing one stops its routines**, which say why. Their bots are told at their next turn. Revoking a device in Settings → Devices removes the folders it gave, in the same transaction.
- **At most 20 folders and 50 folder routines** that are on.

### Which computer

- **The folder's own computer looks at it.** A folder on the server's own disk is listed by the server itself: one picked in the desktop app that runs the server (its device is the one signed in on that computer), or one typed as a path on the server. A folder picked in a desktop app connected to a server elsewhere is that computer's. The app lists it and reads its files for the server, over a link of its own: it dials `HTTP_PATHS.folderHost` with its device token whenever it links its browser to that server (0110), and only to the server it keeps. The server asks it for one thing at a time: a folder's listing, a piece of a file. The app tells it when a folder may have changed.
- **The app serves only the folders the person picked in it.** It keeps that list itself. A folder the server asks for that is not on it is refused, and the routine stops, saying so. The server never gets anything else of that computer.
- **A computer that is off is not a stop.** The routine says "Waiting for the laptop" while the app is not linked, and starts where it left off when it comes back.

### What arrives

- **A file arrives when its name is new at the folder's top level and it has held still.** Its size and modification time are the same on two looks two seconds apart. A file still growing waits.
- **Names that are not a finished file are passed over:** what browsers write a download under (`.crdownload`, `.part`, `.partial`, `.download`, `.opdownload`, `.tmp`, `.!qB`), office lock files (`~$…`, `.~lock.…#`), hidden names (starting with `.`), and what systems leave in folders (`Thumbs.db`, `desktop.ini`, `.DS_Store`). Subfolders are not followed.
- **A rename is no arrival, unless it ends a download.** A new name with the same file identity (inode, or file index on Windows) and size as a name just gone is a rename. It runs nothing when the old name was a finished file, and it is an arrival when the old name was a partial one: `report.pdf.crdownload` becoming `report.pdf` is the download finishing.
- **Files that arrive together run once.** The run starts ten seconds after the last of them, with at most 50 of them, so a batch of photos is one run, not fifty. Beyond 50, the wake says how many more arrived with them.
- **A routine can name the files it wants** by up to ten name patterns (`*.pdf`, `fatura*`), case-insensitive. Without them, every file counts.

### How a file reaches the bot

- **Each file of up to 25 MB is copied into the bot's `files/inbox/`**, piece by piece, as a file the person sends is. The run's wake names each copy by its place in the workspace. That is the same limit as any attachment.
- **A larger file is named, not copied.** On the server's own folder, the wake gives its path, and the bot may open it where it is, as far as its permission mode lets it. On another computer, it stays there, and the wake says so with its size.
- **The bot never gets the folder.** It gets the files that arrived, and nothing else of the folder or the computer. A file deleted before it could be copied is named as gone.

### When it looks

- **The system's change notices nudge a look,** gathered for a second: inotify on Linux, FSEvents on macOS, `ReadDirectoryChangesW` on Windows, through Node's `fs.watch`. Node's documentation says they can be unreliable or missing on network file systems, and that on Linux and macOS a folder deleted and made again is no longer watched (**Read** in the Node.js 26.13.1 `fs` documentation, "Caveats"). So a look that finds the folder with another identity starts its notices again.
- **A look every minute catches what notices miss.** A listing whose content has not changed answers in a few bytes from the computer that has it.
- **A folder of more than 10,000 entries stops its watch**, which says so. Listing it every minute would cost more than the watch is worth on a small server.

### What was missed

- **Each watch keeps the folder's listing as it last saw it.** Its first look after the server starts, or after a computer's app links again, compares the folder with that listing. What arrived meanwhile runs the routine once. The wake says the files were found as J3 Bots started again, or as the app on that computer connected again, without a time it cannot know.
- **What a look finds is kept in one transaction:** the new listing, the files still settling, and the files waiting for a run. A server that stops before the run starts runs it once it is back. Starting the run clears the waiting files in the same transaction, so it runs once, not twice.

### Stops, as 0127's

- **A folder that is gone or no longer readable, that has too many entries, or that a computer refuses, stops its watch.** That pauses the routine, which says why, records a line in the conversation and tells the bot at its next turn. Turning the routine back on looks at the folder anew, from what it holds then.

### What the person sees

- **The routine reads in their words**, made from the folder and the patterns, never from the bot's prose: "When a file arrives in Downloads", "When a file arrives in Downloads · *.pdf". In Portuguese: "Quando chegar um arquivo em Downloads".
- **Its state, in one line:** "Watching · on the laptop · last file at 10:42", "Waiting for the laptop", "Stopped · the folder is gone".
- **Its runs list the files each one had.**

### Within protocol 11

- **`folder` is one more trigger a client names** in `routines.subscribe`'s `triggers` (0127). A client of 0.19.0 sends `["event", "page", "folder"]`. An older one never gets folder routines.
- **Its changes and runs are `watch-routine-change` and `watch-routine-run` entries**, whose trigger is open (0127). No new kind of entry is needed.
- **Settings → Folders shows only on a server that says it has them,** with `folders: true` in the roster snapshot, as `screenRecordings` does (0098). The folders themselves are `folders.subscribe`, `folder.add` and `folder.remove`.

## Costs

- **Nothing watches a computer while its app is closed.** What arrived then runs the routine once the app is back, so the bot learns of it late.
- **A file that changes in place is not an arrival.** A statement overwritten each month under the same name runs nothing. A schedule that compares the file still can.
- **A copy that pauses longer than two seconds,** as a slow network copy can, may be taken for complete. The run then gets the file as it was then. **Assumed**: none of the three systems was tried with a copy that stalls.
- **File identity is Node's `ino`**, which its documentation calls the file system's own inode number. That Windows gives a number there that stays the same across a rename, on NTFS, exFAT and network drives, is **Assumed**. Where it does not, a rename of a finished file runs the routine once, as if the file had arrived.
- **Files are copied,** so a run's files take the bot's disk until the bot or the person removes them, as attachments do.
- **The desktop app holds one more link** to the server while it runs.

## Rejected

- **A bot naming any path.** The server's disk holds its secrets, and a computer's disk the person's whole life. A list the person keeps is a boundary they can see.
- **Rules in the bot's prompt about which folders to watch.** A boundary the model is asked to hold is no boundary.
- **The desktop app pushing every file to the server.** The server takes a file only when a routine wants it, and only what the limit lets it take.
- **The app deciding what arrived.** The rules for a finished file, a rename and what was missed would then live on two sides, and the app's would differ by version. The app lists and reads; the server decides.
- **Notices alone.** They miss what network shares change, and nothing at all while the watcher was down.
- **One run per file.** A batch of photos would wake the bot fifty times for one chore.
- **Raising the copy limit for folders.** Every other file a bot gets has 25 MB. A screen recording has more because it is one file the person chose to send (0098), not whatever lands in a folder.
