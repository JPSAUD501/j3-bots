# 0135: A message from Telegram goes on in the app as a reply

**Status:** Accepted for 0.20. Amends [0094](0094-a-message-quotes-messages-a-reply-whole-a-quote-a-passage.md): a message of a bot's conversation may quote one of the same bot's Telegram conversation.

## Context

A bot's Telegram conversation is read-only in the apps ([0133](0133-a-bots-telegram-chat-is-a-conversation-of-its-own-that-the-apps-only-read.md)). Someone reading it at their computer often wants to go on with something said there: answer at length, attach a file, or bring another bot in. Until now a quote named a message of its own conversation or room only, and a quote of any other was refused.

## Decision

**Reply in app, on a message of a bot's Telegram conversation, puts a reply to it in the draft of the bot's conversation in the apps, marked as from Telegram. A message of a bot's conversation may quote messages of the bot's Telegram conversation; nothing else quotes across conversations.**

- **One direction.** The server takes a quote of a message of the bot's Telegram conversation in a message sent to that bot's conversation, and marks it `channel: "telegram"`. It refuses one in any other conversation or room, and the Telegram conversation quotes only its own messages, as a reply in Telegram does.
- **The apps say where it was said.** Where a quote shows who said it, one from Telegram reads "{name} · on Telegram". It does not go to the original on a tap, as a quote of the same conversation does: the original is in the Telegram history, which the header's button opens.
- **The bot is told.** In the envelope, a quote from Telegram carries `conversation="telegram"`, and the line that explains quotes says what it means.

## Consequences

- The person goes on in the app with no copying, and the bot knows which message they mean and where it was said.
- A quote of a message that is later deleted keeps its words, as every quote does.

## Alternatives considered

- **Copy the text into the draft.** The bot loses which message it was and where; a long message becomes a wall of text.
- **Reply in Telegram from the app.** The Telegram conversation is read-only in the apps, as the owner decided.
- **Quotes across any two conversations.** Nobody asked for it, and every quote would then need to say where it comes from, for little use.
