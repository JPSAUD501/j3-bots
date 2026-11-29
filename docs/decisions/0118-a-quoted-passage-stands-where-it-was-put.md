# 0118: A quoted passage stands where it was put in the message

**Status:** Accepted for 0.17; the Android app follows it from 0.18, and [0121](0121-a-page-asked-about-stands-where-it-was-put.md) puts a page of the browser in the text the same way. Amends [0094](0094-a-message-quotes-messages-a-reply-whole-a-quote-a-passage.md) (what the bot reads of a passage) and [0106](0106-quotes-sit-in-the-field-and-nothing-sits-under-it.md) (where a passage sits in the composer and in a sent message).

## Context

Until 0.16 a quoted passage waited in the composer as a chip above the text, and a sent message showed its passages as blocks over its words. Someone who quoted two passages to answer each one wrote "the first… the second…", and the bot had to pair them back up. The owner asked for T3 Code's behaviour: a passage goes in the text where the person is typing, as a small chip, and the message reads with each chip in its place.

T3 Code does this for citations of an assistant's text (**Read** in `pingdotgg/t3code` at `db51b671`, `packages/shared/src/assistantCitations.ts`). Each citation is a chip in its composer. The text it sends its model holds a marker at each chip's place, and the citations go in a list beside the text, each with an id, the words, up to 32 characters of the text before and after them (`ASSISTANT_CITATION_CONTEXT_LENGTH`), and the person's comment.

## Decision

**A passage quoted into a draft goes in its text, at the caret, as an inline chip. The message keeps where each passage stands in its text, shows each chip there, and tells the bot where it was put. A reply, which is about a whole message, stays above the text. Messages sent before this keep their quotes as they are.**

- **In the composer.** Quote puts the passage where the caret last stood in the field, or after the text when the field never had it, and the caret lands after the chip. The chip shows a quote mark, the words cut short, a pencil for the comment where the server takes one, and an ×. It is one atomic token, drawn by the same mechanism as a placed file's chip and a mention, on the web and in the Android app's own field ([Clients](../architecture/clients.md)): Backspace or Delete takes it whole, the caret steps over it, a selection takes it whole, and a paste of the character that marks it is read as nothing. On the web a copy gives its words in quotation marks. Tab from the field reaches each chip's pencil; on Android, where the chip has no room for one, a tap on it opens its comment. A keyboard composes (an IME, a phone's suggestions) in the text around a chip as it does around a file's. Quoting a passage the draft already quotes leaves it where it is, with the newer comment if it brings one. 0094's limits hold: up to three quotes, at most one whole.
- **In the draft.** The text marks each placed passage with U+FFF9, as U+FFFC marks a placed file. The draft keeps its quotes in an order the marks follow: the reply first, then the placed passages in the order their marks stand, then any placed nowhere. A draft kept on a device before this has no marks, so its passages show above the text.
- **In a sent message.** Each passage shows as an inline chip at its place in the text, and a tap on it goes to its source, as a block's does. Each placed passage's comment follows the text, after a small copy of its chip, in the order of the chips. A reply, and a passage without a place, is a block above the words as before.
- **What the server takes.** A passage's `QuoteRequest` may carry `start`, where the passage starts in its source's text (it must start there, word for word), and `at`, its place in the message's text, counted in UTF-16 units. A reply carries neither. The places must stand in the order of the quotes, within the text, and never between the two halves of a surrogate pair. Anything else refuses the message with `Invalid("quotes")`, nothing written.
- **What the message keeps.** A kept passage carries `start`, the words before and after it in its source (`before` and `after`, up to 32 characters each, whitespace folded, never half a character), and the quote carries `at`. A quote without `start` is found at the first place its words stand.
- **What the bot reads.** The operator's message holds `<quote n="N"/>` at each placed passage's place, `N` being the number of its data block. The block says, besides what it said before, the `before` and `after` words, and `QUOTES_LINE` says what the marker and the context are. The comment stays the operator's word inside their `<message>`, as 0106 has it, since putting it in the data block would make it data. A passage without a place is read as before, after the message.
- **Protocol 11 holds.** Every new key is optional. A 0.16 client drops them and shows the message as it showed every quote: blocks above the words, which still say who said what. A 0.17 client on a 0.16 server sends them and the server drops them: the message keeps its quotes without places, and shows them above the words. Nothing needed a migration, and no message was rewritten.

## Costs

- **A place is a number beside the text.** A client that edits the text must move the marks with it. Only the client-runtime's draft does so.
- **The context is a little more to read for the bot.** Up to 64 characters per passage, which tell apart two places where the same words stand.

## Rejected

- **The marker written in the stored text**, as T3 Code writes its markers into the text it sends. A 0.16 client, a preview in the roster, a reply to the message and `read_room` would all show the marker as text. A place beside the text costs the text nothing.
- **A reply as an inline chip.** A reply answers a whole message, not words in it, and reads best before the answer.
- **Finding a passage by its context,** as T3 Code's selector does. J3 Bots' server checks the passage once, word for word, at the place the client says it starts; the context is for the bot to read, not to find it again ([0094](0094-a-message-quotes-messages-a-reply-whole-a-quote-a-passage.md)).
- **A second token mechanism for quotes.** The field already draws placed files as atomic chips and mentions as atomic runs; a passage is one more kind of chip there.
