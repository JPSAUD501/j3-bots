# Telegram

Talk to your bots in Telegram. Each one gets a Telegram bot of its own, and answers only you.

## Set it up once

Open **Settings → Telegram** in J3 Bots. It walks you through three steps:

1. **Create your hub.** This is one Telegram bot that belongs to you and makes the others. Open
   Telegram's @BotFather, send `/newbot`, and give it the name and username J3 Bots suggests.
   BotFather answers with a token: copy it.
2. **Paste its token.** Treat the token as a password. Whoever has it controls that Telegram bot.
3. **Link your account.** Open the link and press **Start** in Telegram. It works once, for ten
   minutes.

## Put a bot there

Open the bot's settings and press **Put … on Telegram**. Confirm in the window Telegram opens. Your
hub tells you when the bot is ready.

If J3 Bots says it couldn't turn on your hub's Bot Management, turn on **Bot Management Mode** for
the hub in @BotFather. Until then, make a bot for each one there and paste its token.

## Talk

Send text, photos, files and voice messages. Telegram does not give a bot files over 20 MB. `/stop`
stops what it is doing.

**What you say in Telegram stays in Telegram's conversation.** The bot remembers both, but the two
are separate. In the app, the Telegram button at the top of the bot's conversation shows it, and
**Reply in app** carries one message over.

Approvals and simple questions have buttons in Telegram. Passwords, and steps in the bot's browser,
never go through the chat: they open in the bot's panel, or wait in the app.

The **Panel** button beside the message field opens that panel. Telegram can open it only if your
server has a public `https` address, or if both the server and your phone are on
[Tailscale](./remote-access.md#from-anywhere-with-tailscale).

## If a bot goes quiet

Look at **Settings → Telegram**, which says how each one is doing.

| It says | What to do |
| --- | --- |
| Token revoked | Press **Reconnect**, or paste a new token from @BotFather. |
| Something else reads its messages | Another program, or another J3 Bots server, uses the same bot. Turn it off there. |
| Blocked in Telegram | Unblock the bot in Telegram. |

If your server was off for more than a day, messages you sent meanwhile may be lost.

## Stop using it

**Take off Telegram**, in a bot's settings, removes one bot. **Turn off Telegram**, in **Settings →
Telegram**, removes all of them and the hub. Both keep the conversations in J3 Bots. The Telegram
bots themselves stay in your account until you send `/deletebot` to @BotFather.
