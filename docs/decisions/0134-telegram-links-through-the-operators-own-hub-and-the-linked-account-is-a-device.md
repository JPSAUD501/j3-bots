# 0134: Telegram links through the operator's own hub, and the linked account is a device

**Status:** Accepted for 0.20; setup revised for 0.21, where J3 Bots turns the hub's Bot Management Mode on itself. Narrowed by [0136](0136-a-mini-app-acts-for-the-one-bot-whose-telegram-bot-opened-it.md): a Mini App opened from a bot's Telegram bot gets a session for that bot alone, never the device's authority.

## Context

A bot's Telegram conversation ([0133](0133-a-bots-telegram-chat-is-a-conversation-of-its-own-that-the-apps-only-read.md)) speaks with the operator's authority: a message there wakes the bot as the operator's own, and a button there allows a command. So J3 Bots must know which Telegram account is the operator's, and nobody else may reach a bot through its Telegram bot, whose username anyone can find.

Every Telegram bot is made in BotFather, Telegram's own bot, by a person, who gets its token. Since Bot API 9.6 a bot with Bot Management Mode on can create bots for its owner, each confirmed by them in a Telegram window, and take each one's token (`getManagedBotToken`), give it a new one (`replaceManagedBotToken`) and restrict who may talk to it (`setManagedBotAccessSettings`). Since Bot API 10.5 a bot's own token can turn its Bot Management Mode on (`setMySettings` with `can_manage_bots`), and `getMe` says whether it is on (Bot API 10.5, **Read**). Telegram offers no way for J3 Bots to make the hub itself: only a person makes a bot in BotFather, and copies its token.

## Decision

**The operator makes one bot of their own in BotFather, the hub, and gives J3 Bots its token. The hub links their Telegram account with a one-time link, and creates each bot's Telegram bot. The linked account is one of J3 Bots' devices.**

- **Setting up.** Settings → Telegram walks the operator through three steps, one open at a time and the done ones folded: make the hub in BotFather (its link, a QR code of it on a desktop, a suggested name and username to copy, and what to do there: `/newbot`, the name and username, copy the token), paste its token, and link their account.
- **The hub.** The server checks the pasted token with Telegram (`getMe`) before it saves it, and says why it does not take one: not a token, refused by Telegram, Telegram not answering, or already used here. Then it turns the hub's Bot Management Mode on (`setMySettings`) and takes it as on only once `getMe` says so. While it is off, as when Telegram refuses or does not answer, the server tries again every 5 minutes, and Settings says plainly that J3 Bots could not turn it on, with how to turn it on in BotFather; until then each bot's Telegram bot is one the operator pastes the token of. That Telegram turns it on for a bot's own token is **Assumed**: it has not been tried against Telegram. The token is sealed in a file of the channels' own, `channels/tokens.sqlite`, under a key derived from the secrets' key: the secrets' own database is left as a release without Telegram reads it, so a rollback never costs a secret. No bot uses a token and no list shows one; it is never written to the database or a log, never sent to a client and never shown back.
- **The link.** Settings gives a one-time link to the hub (`t.me/<hub>?start=<code>`), whose code is 128 random bits, kept as its hash, and works once for 10 minutes: a QR code and a button on a desktop, for Telegram on the phone or on the desktop, and a button on the phone. The Telegram account that presses Start there is linked. Linking another account replaces it.
- **The linked account is a device.** Linking makes a device for it (`Devices.mintChannel`), listed in Settings → Devices with the others; revoking it there unlinks the account, as Unlink in Settings → Telegram does. No client signs in as that device: its token is made and dropped at once, so the server keeps only a hash of a token nobody holds. A Mini App acts for the linked account too, in a session limited to one bot ([0136](0136-a-mini-app-acts-for-the-one-bot-whose-telegram-bot-opened-it.md)).
- **The bots' Telegram bots.** A hub with Bot Management Mode on creates a bot's Telegram bot when the operator asks in that bot's details: Telegram opens its window with a suggested username (a desktop shows its link as a QR code too), the operator confirms, and the server takes its token and restricts it to the operator (`is_access_restricted`). When the token stops working, Reconnect asks the hub for a new one. Without Bot Management Mode, the operator makes each bot's Telegram bot in BotFather and pastes its token. Each token is sealed as the hub's is. The server sets each one's name, short description, `/stop` command and profile photo, its avatar at rest, from the bot's profile, in the language of the operator's Telegram app.
- **Nobody else reaches anything.** Updates from anyone but the linked account, and from anything but the private chat, are read and passed over, without an answer. The hub itself only links the account and says where the bots are.
- **What it stops.** Unlinking, or revoking the device, stops every bot answering on Telegram until an account is linked again; the tokens stay. Taking a bot off Telegram forgets its token, and turning Telegram off forgets the hub, the account and every token; a bot the hub made has its token revoked through the hub first, so a Telegram bot J3 Bots let go of holds no token that still works. Another hub unlinks the account, which was linked through the one before. The Telegram conversations stay in J3 Bots. The Telegram bots stay in Telegram until the operator deletes them in BotFather.

## Consequences

- J3 Bots has no bot, key or service of its own on Telegram: each operator's bots are their own, and so is what Telegram knows of them.
- Setting up takes the operator to BotFather once, for the hub, where they make it and copy its token, and to Telegram's window once per bot.
- A hub whose Bot Management Mode J3 Bots cannot turn on still works, with a token pasted for each bot.
- Anything that can read the tokens' file and the secrets' key file can read the tokens, as it can every secret ([Security](../architecture/security.md#telegram)).
- No export carries the tokens, as none carries the browser's sign-ins: on a server the bots move to, the operator sets Telegram up again, and each bot's Telegram conversation is there.

## Alternatives considered

- **One public J3 Bots bot for everyone.** It needs a service of the project's that reads every message, and a token the project holds.
- **One Telegram bot for all of the operator's bots.** One chat would hold every bot, which is not a conversation with each, and Telegram would show one name and one face for all of them.
- **Telegram's login widget.** It needs a website on a domain Telegram is told of, which an operator's own machine usually does not have.
- **Matching a phone number.** A bot never sees a person's number unless they share it, and a number says nothing about who holds the account now.
