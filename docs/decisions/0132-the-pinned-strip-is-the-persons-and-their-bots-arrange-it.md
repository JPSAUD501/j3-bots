# 0132: The Pinned strip is the person's, and their bots arrange it

**Status:** Accepted for 0.19. Replaces the `pinned` flags of bots and rooms with one ordered strip that holds bots, rooms and apps ([0131](0131-a-bot-app-is-the-persons-made-by-a-bot-with-typed-data-every-bot-shares.md)).

## Context

The person pinned bots and rooms with a flag each (`bots.pinned`, `rooms.pinned`), which clients sorted by when each was made: no order of the person's own, and no place for an app. With apps, the owner wanted an app the person opens most to sit beside the bots they talk to, and wanted bots to keep it tidy: a bot may pin and unpin, bots, rooms and apps alike, with no rule that a pin the person made is theirs alone, and the person sees what a bot changed.

## Decision

**The Pinned strip is one ordered list of the person's, of bots, rooms and apps, at most 24. The person arranges it from any device; any bot reads and arranges it with `arrange_pinned`, which leaves a line where its turn speaks saying what it pinned, unpinned or moved.**

- **One list.** The server keeps the strip as rows of `pins`, each a key (`bot:<id>`, `room:<id>`, `app:<id>`) and a position. `Bot.pinned`, `Room.pinned` and `BotAppSummary.pinned` are read from it, so a client that predates it keeps drawing pins as before. The roster snapshot carries the strip in order (`pins`) with its version (`pinsVersion`), which every change to it raises, and a changed frame carries both whole each time it changes.
- **What it holds.** Only what exists, and nothing hidden or archived: deleting a bot, a room or an app takes its pin, and so does moving a bot or a room behind the scenes or archiving an app. An arrangement that names something hidden or archived leaves it out and sets the rest; one that names something gone is `Invalid("pins")`. Pinning an archived app with `app.update` is `Conflict("app-archived")`, and a pin a `bot.update` or `room.update` asks for a hidden bot or room is not made. Past 24 a pin is `Conflict("pins-full")`. Migration 0083 leaves out what was pinned and hidden.
- **The person.** `pins.arrange` sets the whole strip in order, for a drag or a keyboard move, from the version the device last had; `bot.update`, `room.update` and `app.update` pin one at the end or unpin it, as before.
- **No change lost to another.** An arrangement names the strip's version it was made from, and once the strip has changed since, by another device or a bot, it changes nothing and is `Conflict("pins-stale")`. A client then waits for the strip as it is now and makes the same move on it again, a few times at most. A bot is given the strip as it is now and its version, to arrange again from there.
- **A bot.** `arrange_pinned` without `pinned` reads the strip and its version; with it and that version, it sets the whole strip, first to last, by ids from `list_teammates` and `list_apps`. It needs no approval and follows no rule of who pinned what. A change shows as a `pins-changed` notice where the call's turn speaks, naming the bot and what it pinned, unpinned and whether it moved any; a routine's turn, which speaks to no one, shows it in its bot's conversation.
- **Protocol 11 holds.** The strip is a field older clients pass over, and `pins.arrange` is called only against a server whose snapshot carries `pins`.

## What it costs

- **A bot can undo what the person arranged.** That is what the owner asked for; the line in the conversation is how the person sees it, and they can put it back.
- **The whole strip in every change.** A bot or a device sends the strip as it should be. Two arranging at once do not leave the last one's: the second is refused and made again on the first's strip, which costs a round trip and, under steady contention, a move that gives up after a few tries.

## What was rejected

- **Keeping a flag per kind.** It gives the strip no order, and an app a third flag.
- **Last writer wins.** Simpler, but a bot's arrangement could undo a move the person had just made on another device, unseen.
- **A pin the person made is theirs alone.** The owner chose bots that keep the strip tidy, with the change shown, over a rule they must work around.
