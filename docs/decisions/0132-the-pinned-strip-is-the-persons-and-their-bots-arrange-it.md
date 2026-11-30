# 0132: The Pinned strip is the person's, and their bots arrange it

**Status:** Accepted for 0.19. Replaces the `pinned` flags of bots and rooms with one ordered strip that holds bots, rooms and apps ([0131](0131-a-bot-app-is-the-persons-made-by-a-bot-with-typed-data-every-bot-shares.md)).

## Context

The person pinned bots and rooms with a flag each (`bots.pinned`, `rooms.pinned`), which clients sorted by when each was made: no order of the person's own, and no place for an app. With apps, the owner wanted an app the person opens most to sit beside the bots they talk to, and wanted bots to keep it tidy: a bot may pin and unpin, bots, rooms and apps alike, with no rule that a pin the person made is theirs alone, and the person sees what a bot changed.

## Decision

**The Pinned strip is one ordered list of the person's, of bots, rooms and apps, at most 24. The person arranges it from any device; any bot reads and arranges it with `arrange_pinned`, which leaves a line where its turn speaks saying what it pinned, unpinned or moved.**

- **One list.** The server keeps the strip as rows of `pins`, each a key (`bot:<id>`, `room:<id>`, `app:<id>`) and a position. `Bot.pinned`, `Room.pinned` and `BotAppSummary.pinned` are read from it, so a client that predates it keeps drawing pins as before. The roster snapshot carries the strip in order (`pins`), and a changed frame carries it whole each time it changes.
- **What it holds.** Only what exists, and no archived app: deleting a bot, a room or an app takes its pin, archiving an app unpins it, and pinning an archived app is `Conflict("app-archived")`. Past 24 a pin is `Conflict("pins-full")`.
- **The person.** `pins.arrange` sets the whole strip in order, for a drag or a keyboard move; `bot.update`, `room.update` and `app.update` pin one at the end or unpin it, as before.
- **A bot.** `arrange_pinned` without `pinned` reads the strip; with it, it sets the whole strip, first to last, by ids from `list_teammates` and `list_apps`. It needs no approval and follows no rule of who pinned what. A change shows as a `pins-changed` notice where the call's turn speaks, naming the bot and what it pinned, unpinned and whether it moved any; a routine's turn, which speaks to no one, shows none.
- **Protocol 11 holds.** The strip is a field older clients pass over, and `pins.arrange` is called only against a server whose snapshot carries `pins`.

## What it costs

- **A bot can undo what the person arranged.** That is what the owner asked for; the line in the conversation is how the person sees it, and they can put it back.
- **The whole strip in every change.** A bot or a device sends the strip as it should be, so two arranging at once leave the last one's.

## What was rejected

- **Keeping a flag per kind.** It gives the strip no order, and an app a third flag.
- **A pin the person made is theirs alone.** The owner chose bots that keep the strip tidy, with the change shown, over a rule they must work around.
