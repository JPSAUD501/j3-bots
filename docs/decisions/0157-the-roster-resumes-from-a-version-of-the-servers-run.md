# 0157: The roster resumes from a version of the server's run

**Status:** Accepted for 0.24.

## Context

Until 0.24 every roster subscription started with a snapshot: every bot and room, with its state, a preview of its last entry and whether it is unread. A client subscribes on every start and every reconnect, so a phone that loses its link for a moment downloads the whole roster again. On the speed bench's home (20 bots, 5 rooms) a snapshot is about 24 KiB, 3.5 KB deflated, and the client decodes and draws all of it again. A start from the device's copy ([decision 0155](0155-a-client-starts-from-a-copy-of-what-it-last-showed.md)) still waited for that snapshot to replace the copy.

A conversation already resumes from a sequence of the `changes` table. The roster cannot do the same: what a roster item shows is mostly not recorded there. A bot's state comes from its turns, wakes, cards, sessions and the engine's status, and from what the server holds in memory (whether it is typing), and changes on every event of a turn. Those changes are told to live subscribers in memory (`ChangeLog.touch`, the `bot`, `sections` and `pins` scopes), and the live roster builds an item again for each (**Read** in `apps/server/src/roster/Roster.ts` and `apps/server/src/persistence/ChangeLog.ts`).

## Decision

**The server numbers every change it tells, in memory, and the roster resumes from such a number of the same run of the server. Anything it cannot resume from gets a snapshot, as before.**

- **Numbers.** `ChangeLog` numbers each change it tells to live subscribers, of any scope, from 1 after each start, and keeps the last number told for each scope. Each start draws a run id at random. A roster version is `<run>.<number>`.
- **Versions on the wire.** A snapshot carries the number told just before it was read, a `changed` frame the number of the change it came from. A change that leaves every item as the client last got it still sends nothing, so a client may hold an older version than the server has reached; resuming from it sends a little more, never less.
- **Resuming.** `roster.subscribe` takes `after`, the last version a client applied. When it is of this run and not past the last number told, the server starts with `resumed`: the item of every bot told about since (its own scope, its conversation's or its Telegram conversation's), of every room any of those bots is a member of, since a room shows its members' work, and of every room told about; a removal for each of them that is gone; and the sections, the Pinned strip and what the server serves, always whole, as a snapshot carries them. A version of another run (the server restarted since), one this run never reached, or anything that is not a version gets a snapshot.
- **What must hold.** Every change to what a roster item shows must be told under the item's scope. The live roster already needed that; a resume needs it as well. One change was not told: a provider's usage limit coming, moving or going, which makes a bot with no turn read as blocked. The server now tells it for each bot on that provider (`BotStates.watchProviders`).
- **Who resumes.** A server that does says `rosterResume: true` in `ServerInfo`, and a client sends `after` only then. An older client sends no payload and gets snapshots, without versions it would not read. An older server takes any payload and sends a snapshot. Protocol 11 is unchanged.
- **The client.** It keeps the version of the roster it holds, and keeps it in the device's copy beside the items (`RosterSnapshot.version`, an optional key, so the copy's format stays and an older copy is read without one). A start from the copy waits up to a second for the copy before it subscribes, and resumes from its version; a reconnect resumes from the version in memory.

## Consequences

- **A reconnect, and a start from the device's copy, receive what changed since:** on the speed bench's home, 503 B when nothing changed and 2,098 B for the phone profile's reconnect, in place of about 23 KB, and the client merges a few items in place of replacing every one. The server answers a resume in about 1 ms, a snapshot in about 7 ms.
- **A server restart costs one snapshot per client**, as every connection cost before.
- **The server keeps one number for each scope it has told during its run**: each bot, room, conversation, Telegram conversation and bot app, a few more. That is bounded by what the person has, not by time.
- **A resume may send an item that did not change**, as when a change was told and left it as it was. It never leaves out one that did, as long as every change is told under its scope.

## Rejected

- **A sequence in the database**, written for every change the roster shows. The `bot` scope is touched on every event of a turn: that would be a write for each, and what the server holds in memory, as typing, would still need a number of its own. A run's numbers in memory cost nothing and only lose to a restart, which ends every socket anyway.
- **A client that sends what it holds** (a hash of each item) for the server to compare. It sends the roster's size up instead of down, and the server still reads every row to compare.
- **Resuming from the `changes` table's sequence**, as a conversation does. It records no bot state, sections or Pinned strip.
