# 0137: A bot's Telegram widget is a fixed template with the bot's data

**Status:** Accepted for 0.20. Builds on [0133](0133-a-bots-telegram-chat-is-a-conversation-of-its-own-that-the-apps-only-read.md) and follows [0136](0136-a-mini-app-acts-for-the-one-bot-whose-telegram-bot-opened-it.md) for what a tap may do.

## Context

Bot API 10.4 added widgets: a small HTML page that Telegram draws inside a bot's message and runs in a sandbox of its own (**Read**: Bot API `sendWidget`, and the Widgets guide at core.telegram.org/bots/widgets, both on 2026-11-30). A widget has:

- HTML of at most 32 KB, and at most 4 KB once Telegram compresses it with zlib;
- no network, no inputs, no `@font-face`, and only `<button>` for taps;
- a chat state (`chat_data`) of at most 1,024 bytes, which the bot writes when it sends the widget and again later (`editMessageWidgetData`);
- requests: a tap, or a background request while the widget is visible (at most one every 5 seconds), that reach the bot as a `widget_query` update of at most 64 bytes, which the bot answers within 15 seconds (`answerWidgetQuery`), with at most 1,024 bytes.

Widgets work only in private chats. A bot's Telegram conversation is one, so it can show what a chat's text cannot: a routine with its buttons, a chart, a short list to check off.

The question is who writes the HTML, and what a tap may do. A bot could write its own page, as it does for a visual. But a widget's page runs inside Telegram, under the person's own account, and whatever it sends as a request reaches the server as the linked account's.

## Decision

**J3 Bots provides a fixed set of widget templates, and the bot chooses one and gives it data through `say`. A tap reaches only a short list of actions, each on that bot's own things, and only for the linked account.**

- **The templates** are J3 Bots' own HTML, each well under Telegram's limits:
  - a routine with Run now and Pause or Resume;
  - a list from one of the bot's apps, each item checked with a tap;
  - a chart of up to 12 bars;
  - a scoreboard;
  - search results, each opened with `openLink` once the person confirms;
  - a route sketched as SVG from its points, with no map tiles.

  Each draws in the person's Telegram theme (`--tg-theme-*`) and the bot's color, given in hex, the light and the dark. The bot decides when a template fits and what goes in it. Its tool describes what each one is, and nothing more: no rules about when to use one.
- **The data** is what the widget shows and nothing else: a routine's or an app's id and name, a chart's bars, a scoreboard's rows, a route projected into the sketch's box. Labels come in the account's language. Never a secret, and never words of the conversation: the bot's text stays in the message's text. `say` refuses a widget whose data does not fit 1,024 bytes, one of another bot's routine or app, and a widget in a turn that speaks anywhere but Telegram.
- **The actions.** A query's data is one of a short list, checked against the widget it came from:
  - `s`, what a routine's or an app's widget shows now;
  - `run`, `pause` and `resume`, for a routine;
  - `c1:<record>` and `c0:<record>`, checking or unchecking a record in the app's own collection and field.

  Each acts only on a routine of that bot, or an app it made and that is not archived, as the Mini App's requests do ([0136](0136-a-mini-app-acts-for-the-one-bot-whose-telegram-bot-opened-it.md)). The widget is found from the message the query names: a bot's message of that Telegram conversation, whose part that message is the widget.
- **Who may act.** Telegram delivers a widget's query from whoever taps it. The server answers every one, and acts only for the linked account, in the account's own private chat. Anyone else gets a refusal, which the widget shows in words.
- **Answers.** Each answer carries what changed, so the widget draws it at once. The server then writes the widget's chat state again, so it shows the same when it is drawn later. Queries are worked on beside the bot's other updates, a few at once, and the work has 12 seconds from when they came, so the answer goes within Telegram's 15.
- **Late taps.** Telegram keeps a bot's updates for a day, so a tap made while the server was down would otherwise run when it comes back. A batch the server asked for after reading nothing for more than 15 seconds may hold such taps: they are answered as too late and not done, and the person taps again. Asking for what the widget shows is still answered.
- **Where Telegram refuses.** A widget Telegram refuses for what it is (its size, its HTML) is sent as its summary in text instead. A blocked bot sends nothing, as for any message. The apps show the same summary in the conversation's read-only history, under the bot's words.

## Consequences

- A bot can't put its own script inside Telegram. What a widget can do grows only by adding a template, and what a tap can do grows only by adding an action.
- Polling is bounded by the templates: a routine's or an app's widget asks again when it appears, then at most once every 6 seconds while it is visible. That is within Telegram's limit of one every 5.
- The templates have run only in tests, over a page that stands in for Telegram's sandbox, and against a fake Bot API. Their behaviour in Telegram's own clients is **Read**, not **Verified**.

## Alternatives considered

- **The bot's own HTML, as for a visual.** A visual runs in the apps' sandbox and never acts. A widget's requests act as the linked account, so a page the bot wrote would choose what the account does.
- **A Mini App for each of these.** Telegram opens one full screen. A widget is in the chat, as small as what it shows.
- **The bot's message text with buttons (`callback_data`).** Buttons give no chart, sketch or live state, and they stay as they were sent until the message is edited.
