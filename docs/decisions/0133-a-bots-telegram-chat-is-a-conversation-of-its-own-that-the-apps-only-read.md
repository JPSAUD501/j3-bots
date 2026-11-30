# 0133: A bot's Telegram chat is a conversation of its own, which the apps only read

**Status:** Accepted for 0.20.

## Context

The owner wanted to talk to their bots from Telegram, where they already spend the day, without J3 Bots running a service of its own or holding anyone's keys. Telegram gives every bot a private chat with each person who writes to it, and its Bot API lets a program read that chat by polling and write to it, with buttons under a message, files, reactions and a draft that animates while a reply is written (Bot API 10.5, **Read** at core.telegram.org/bots/api, the version of 2026-11-22).

A Telegram chat cannot carry everything a conversation in the apps shows: a room, a turn's folded work and its plan, a visual, a card with several questions, the bot's browser. So there were two ways to give a bot a place in Telegram: show its one conversation in both places, or give it a second conversation, held in Telegram.

## Decision

**A bot can have a Telegram bot of its own, and the operator's private chat with it is the bot's Telegram conversation: a conversation of its own, with its own history, beside the bot's conversation in the apps. The apps read it and never write in it.**

- **A third place for entries.** An entry's target is a bot's conversation, a room or a bot's Telegram conversation (`EntryTarget` `telegram`, `entries.telegram_bot_id`), and a turn's audience is one of the same three (`telegram`). Migration 0084 rebuilds the entries, and the ten tables whose checks named the two audiences there were.
- **What the operator says there wakes the bot as a message in its conversation does.** It is a `user` wake whose audience is `telegram`, so the turn's `say` goes to Telegram. The bot learns where it is from its envelope, as data: `channel="telegram"` and one line saying its `say` goes there. No prompt tells it how to behave on Telegram; what to make of it is the bot's own call. The bot's session, and so its memory of both, is the same.
- **What Telegram shows of an entry.** A bot's message, its text with Telegram's formatting (entities counted in UTF-16, as Telegram counts them), then each file, a picture shown as one. An approval with its buttons: Allow once, Deny and, for what was seen exactly, Don't ask again. A question of one choice with its buttons, and one that takes words, answered by replying to it. Any other card says to answer it in the apps. A visual says the apps show it. While the bot answers, a draft with the bot thinking, and `/stop` stops it. A card answered anywhere is edited in Telegram to say how. Each entry is sent once and edited after, by following the changes of the Telegram conversation from the last one delivered, so a delivery cut short by a restart is completed, never repeated.
- **What reaches the bot from Telegram.** Text with its formatting, a reply or a quote of one of the chat's messages, photos, files, voice messages as an audio file, and reactions. A file over 20 MB is refused, since a bot cannot download one (Bot API, `getFile`, **Read**). A voice message is not transcribed.
- **Only the server talks to Telegram, and only by polling.** Each Telegram bot has its own long poll; no webhook is set, so no address of J3 Bots is ever given to Telegram or exposed to the internet. Telegram keeps updates nobody fetched for 24 hours (Bot API, Getting updates, **Read**): a poll that resumes after more than a day marks the gap in the Telegram conversation, and says it in Telegram.
- **The apps read it.** A bot's conversation header has a Telegram button while the bot is on Telegram, with a dot for something unread, and the waiting, live and stopped treatments. It opens the history: the same bubbles, cards and notices, no composer, no reactions and no edits. A card waiting there is answered there, and the answer closes it in Telegram too. Each message offers Reply in app ([0135](0135-a-message-from-telegram-goes-on-in-the-app-as-a-reply.md)), Copy and Open in Telegram. The server refuses anything an app writes there (`Conflict` `telegram-read-only`), and the protocol's types say so: `message.send`, drafts, notifications and links take an `AppTarget`, a bot's conversation or a room.
- **One row per bot.** The roster previews whichever of the bot's two conversations spoke last, marked "On Telegram:" when it was Telegram, and Telegram never makes the row unread: Telegram has its own unread count.
- **Each message notifies once, where it was said.** The apps never notify for the Telegram conversation; Telegram does. While the operator has the history open in an app, the server sends there silently (`disable_notification`).

## Consequences

- The bot has two histories with the operator. The opening line of the history says so, and the bot remembers both.
- A routine, a room or a teammate never speaks in the Telegram conversation; only a turn that Telegram started does. A bot that wants to reach the operator on Telegram from elsewhere cannot, for now.
- A card with several questions is answered in the apps only. Help in the bot's browser and a request for a secret are answered in the apps, or in the bot's panel, which Telegram opens as a Mini App ([0136](0136-a-mini-app-acts-for-the-one-bot-whose-telegram-bot-opened-it.md)).
- What summarizes a conversation for a new session (`digestOf`) reads the bot's conversation in the apps, not its Telegram conversation, and usage data counts a turn there as a conversation's.
- The apps have no message search, so neither conversation can be searched.

## Alternatives considered

- **One conversation, shown in Telegram too.** Every entry the apps show would need a form in Telegram, or would be missing there without the person knowing, and each message would notify twice. Telegram would be a weaker client of a conversation it cannot show.
- **A composer in the apps for the Telegram conversation.** The owner asked for it to be read-only: what is said in Telegram is said in Telegram, and Reply in app carries a message over to go on in the apps.
- **A webhook.** It needs an address on the internet that Telegram can reach, and J3 Bots runs on the operator's own machine, often behind a home router.
- **A relay of J3 Bots' own.** It would read every message, need keys of the project's and run as a service; the owner asked for none.
