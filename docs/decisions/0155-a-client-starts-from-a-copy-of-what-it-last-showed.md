# 0155: A client starts from a copy of what it last showed

**Status:** Accepted for 0.24.

## Context

Until 0.24 a client held nothing between launches except the credential, drafts, unsent messages and look picks. Every start, cold or warm, waited for the network before it showed anything useful: the roster after the socket handshake and the roster's snapshot, and each conversation after its own snapshot of up to 100 entries. On a phone 150 ms from its server, the roster took about 2.5 s on a warm start. The 0.24 speed research measured this, and found that the server is not the bottleneck: a roster snapshot costs it 27 ms.

`entries.subscribe` already resumes. A client that passes the sequence it last applied as `after` gets only what changed since, or a snapshot when the server cannot replay that far (**Read** in `apps/server/src/persistence/ChangeLog.ts`: a sequence the server never handed out, one older than the change log keeps, or more than 500 changes, all start over from a snapshot). The roster always starts with a snapshot.

## Decision

**Each client keeps, on the device, a copy of the roster and of the newest entries of the conversations it showed last, and draws them, marked stale, until the server answers. Each conversation then resumes from the sequence kept with it.**

- **What is kept.** The latest roster snapshot, with the items as they stand now and the version they stand at, from a server that sends one ([decision 0157](0157-the-roster-resumes-from-a-version-of-the-servers-run.md)). For each conversation, its newest entries (at most 100, the size of the server's first frame), whether it has older ones, and the sequence they are current at. Entries carry what the conversation shows: message text, cards, the names of files. Nothing else is kept: no credential or token, no secret, no draft (drafts have their own store), and nothing a bot's session holds.
- **Where.** In a store of its own, apart from the records nothing may lose (`CacheStorage`):
  - **the web and the desktop app**: a new IndexedDB database, `j3-bots-cache`, at version 1. Its own database, because a store added to `j3-bots` or `j3-bots-look` would mean a new version of that database, which a tab of an older release still open on the same origin would then fail to open;
  - **Android**: a SQLite database file of its own, `j3-bots-cache.db`, in the app's private storage.
- **Whose.** Every record notes the pairing that wrote it. A client reads only its own pairing's records, and removes every other pairing's as soon as it follows one. A device with no pairing (signed out, refused or unpaired) removes the whole cache. A pairing belongs to one server, so this also keeps the copy of one server's conversations from ever showing for another.
- **How big.** The roster and at most 24 conversations, each record at most 500,000 characters (a conversation is cut to its newest entries until it fits), and 4,000,000 characters in all. The conversations written longest ago go first.
- **When it is written.** A few seconds after what the client holds changes, so a bot at work costs one write every few seconds, and at once when the app goes to the background. A conversation is written as the server last sent it, without the messages still being sent.
- **What it is used for.** Only for showing. The roster and each conversation are `ready` and `stale` until the server answers, as after a disconnection. The roster resumes from the version kept with it ([decision 0157](0157-the-roster-resumes-from-a-version-of-the-servers-run.md)); where the server cannot resume from it, or does not resume the roster at all, its snapshot replaces the kept one. Either way what the server says it serves replaces what the kept one said. A conversation subscribes with the kept sequence. Nothing is sent, marked read or decided from the copy.
- **Prefetch.** Two seconds after the roster is current, the client brings up to date the copy of the four conversations it is likely to open next: the unread ones, then the pinned ones in the strip's order, then the most recently active, leaving out hidden ones and those it already holds. Each takes one `entries.subscribe` frame, resumed from its copy when there is one, and the subscription ends at once. Nothing is marked read.
- **Records that no longer decode** (a later release changed the shape of an entry) are removed as they are read, and the client waits for the server, as before.

Protocol 11 is unchanged: the copy is the client's own, and resuming is what reconnecting already did. The roster snapshot's schema is now named in the contract (`RosterSnapshot`) so the client decodes its copy with it.

## Consequences

- **A warm start draws the roster and the conversations it kept from the device, without waiting for the network.** A conversation prefetched or seen before opens at once, and the server sends what changed since, often an empty frame, in place of a snapshot. Where the network is the slow part, as on a slow or distant link, the roster shows in a third of the time. Where the device's processor is, as on a slow phone, drawing the screen is most of the wait. The web client draws it from the copy in one step once the client has started, so the socket opening and the server's roster arriving meanwhile do not have it drawn again: on the speed bench's phone profile the roster shows about 1 s after the starting screen and becomes current about 1 s later, where a draw begun again showed it, already current, only after 1.6 s. Drawing faster is its own work.
- **Conversation text is on the device's disk** for as long as the pairing lasts. That is no new kind of exposure: drafts and unsent messages were already there, in the same places. On the web and the desktop app, only pages of the server's origin (the app's own, on the desktop) can open the database, and anyone who can read the browser's profile can read it, as with the token in a browser. On Android, the file is in the app's private storage, which other apps cannot read. Signing out, or the server refusing the device, removes it.
- **Several windows of one browser write the same records.** Each writes what it holds, and the last write stands. A window that learns late that its pairing ended may write once more under that pairing; the next window to follow a pairing removes it, and no window ever reads it.
- **A stale copy is shown for the length of a resume**, as a disconnection already showed one. A conversation whose server cannot replay that far gets a snapshot, which replaces the copy.

## Rejected

- **Keeping the copy in the existing `j3-bots` database.** It would need version 2, and an open tab of an older release would then fail every call to its drafts and outbox until it reloads.
- **Keeping every conversation in full, as Telegram's clients keep a local database.** That is a sync engine with its own consistency problems. The newest page of the conversations seen last is what makes a start instant, and the server still holds the rest.
- **Encrypting the copy.** The key would have to be on the same device, readable by the same page or app. It would protect nothing that the drafts beside it leave open.
- **The service worker's cache, or HTTP caching of the snapshots.** They are socket frames, not HTTP responses, and a cached snapshot could not be resumed.
