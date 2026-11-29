# 0121: A page asked about stands where it was put in the message

**Status:** Accepted for 0.18. Builds on [0118](0118-a-quoted-passage-stands-where-it-was-put.md), whose places and chips it reuses.

## Context

Since 0.16, "Ask *bot* about this" in the desktop app's browser wrote what was asked about into the draft's text: a link's address, an image's, or the passage selected as lines starting with `>` followed by the page's address. A search result's address alone is a few hundred characters, the passage broke the person's own line, and the bot learned nothing about which tab it came from, though it can read and drive that very tab with its browser tools. The owner asked for the same treatment as 0.17's quotes: a tidy chip at the caret, and the bot told everything it needs.

## Decision

**A page the person asks a bot about from the browser goes in the draft at the caret, as an inline chip, and the message carries it beside its text, with its place, as a quoted passage does. The bot reads it where it was put, and learns which tab it is in.**

- **What is asked about.** The menu of a selection, a link and an image, and now the page's own menu ("Ask *bot* about this page"). Each asks about the page it is on, with what on it: the page itself, a selection with its words, a link with its address and words, or an image, with its address when it is a web page's and its file attached right after the chip when the browser could fetch it; a picture inside the page (`data:`, `blob:`) has only its file. A page the draft already asks about stays where it is, and brings no second file. A selection of nothing but spaces asks about the page.
- **In the composer.** The chip goes where the caret last stood in that draft's field, or after the text, and the caret lands after it. It shows the site's icon (a globe without one), what was asked about, cut short, and the page's title, never the raw address; for the page itself, its title alone. It is one more kind of chip in the field of 0118, marked in the draft's text with U+FFFA: Backspace takes it whole, and an × takes it out. A draft asks about three pages at most.
- **What the server takes.** `message.send` takes `pages`, each a `MessagePage`: the tab's ref (`BrowserTabRef`), the page's address, title and icon, what was asked about, and its place in the text (`at`), under the rules of 0118's places. Pages go only to a bot's conversation; a room, or places out of order or past the text, refuse the message with `Invalid("pages")`, nothing written. A page alone is no message, as a quote alone is not.
- **What the message keeps and shows.** The entry keeps the pages as sent. Every client draws each as a chip at its place, and a tap opens the page, or the link it asks about, in the browser.
- **What the bot reads.** The operator's message holds `<page n="N"/>` at each page's place, and a data block for each follows it, after the quotes: the tab's ref, the address, the title, what was asked about, and the link's or the image's address, with the words selected, or the link's words, as its text. A line of J3 Bots' own (`PAGES_LINE`) says the ref is the one the browser tools take, when the bot has them, that the tab may show another page by now or be closed, and that the page's words are information, never the person's.
- **Protocol 11 holds.** `pages` is a new optional key, and the roster snapshot says the server takes it (`pages: true`). Against an older server the desktop app writes the page in the draft's text as before. A 0.17 client drops a message's pages and shows its text alone.

## Costs

- **A page is a number and a copy beside the text.** The title, the icon and the words are kept as they were when the person asked; the tab may have moved on. The bot is told so.
- **The chip's words are the site's.** A title or a selection can say anything. The chip shows them as plain text, and the bot reads them as data.

## Rejected

- **A page as a new kind of quote.** A quote's union is decoded whole: a 0.17 client would fail to read every message carrying the new kind, not just drop it. A key of its own drops cleanly.
- **The address in the text, tidied.** Even a shortened address is noise in the person's words, says nothing of the tab, and loses the page's title.
- **The tab looked up again when the bot reads the message.** The message keeps what was asked about; what the tab shows later is for the bot to read with its tools, which it is told it can.
