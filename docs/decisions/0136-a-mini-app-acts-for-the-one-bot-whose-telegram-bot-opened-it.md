# 0136: A Mini App acts for the one bot whose Telegram bot opened it

**Status:** Accepted for 0.20. Narrows [0134](0134-telegram-links-through-the-operators-own-hub-and-the-linked-account-is-a-device.md): a page of J3 Bots opened in Telegram gets less than a paired device.

## Context

Telegram can open a web page inside a chat, a Mini App, from a bot's menu button or from a button under one of its messages. It gives the page `initData`: who opened it, when, and two signatures, the bot's and Telegram's (Mini Apps, "Validating data received via the Mini App" and "Validating data for Third-Party Use", **Read** on 2026-11-30). A bot's Telegram conversation can then show what a chat cannot: the bot's panel, and the apps the bot made ([0131](0131-a-bot-app-is-the-persons-made-by-a-bot-with-typed-data-every-bot-shares.md)).

The page needs a way to the server. The linked account is a device ([0134](0134-telegram-links-through-the-operators-own-hub-and-the-linked-account-is-a-device.md)), but no client holds its token, and a paired device's authority is the whole of J3 Bots: Settings, devices, pairing, secrets, every bot and room. A page that held it would put all of that behind whoever can produce a valid `initData`.

## Decision

**A Mini App opened from a bot's Telegram bot opens a session for that bot alone. It proves itself with Telegram's `initData`, and reaches the server on a socket of its own whose requests act only on that bot.**

- **The proof.** The page posts the bot's id and its `initData`. The server takes it only when both of these hold:
  - its `hash`, the HMAC made with that bot's Telegram token;
  - its `signature`, made with Telegram's own Ed25519 key, the production key Telegram publishes, for that bot's id.

  It must also have been opened within the last hour, and by the linked account (`user.id`). The token is not enough on its own, and that is on purpose. The hub can read the token of every bot it made, and anything that reads the tokens' file and the secrets' key can read them all ([Security](../architecture/security.md#telegram)). Telegram's signature can't be made with any of them.
- **The session.** A proof gives a ticket for the Mini App socket, which works once within a minute. The socket is the session: it is held in memory only and ends when the page closes, when the linked device is revoked or the account unlinked, when the bot is taken off Telegram or deleted, and when the `initData` it was opened with is an hour old. A page that reconnects proves itself again, with the same `initData` while it is under an hour old; after that, Telegram opens the page anew. So a page left open, as Telegram Web keeps one, holds no socket past the hour its proof is good for.
- **The scope is the socket's own requests.** The Mini App socket serves `MiniAppRpcs` and nothing else, and none of them names a bot: each acts on the session's bot. They cover:
  - what the bot is doing, with Stop;
  - its routines, each turned on or off;
  - its browser, on or off;
  - the apps it made, opened, with their data;
  - the cards it waits on in its own conversation that a chat in Telegram can't answer ([0133](0133-a-bots-telegram-chat-is-a-conversation-of-its-own-that-the-apps-only-read.md)): a secret it needs, a secret it asks to have saved, and a step in its browser;
  - what a message of its Telegram conversation shows that a chat can't: a visual, and a connector's app its reply opened, run there.

  A request that names an entry acts only on one of the session's bot: a card it waits on in its own conversation, or an entry of its Telegram conversation, which a connector's app's requests are checked against too. A secret saved there is the asking bot's alone; the apps can share it with more. The tab of a step in the browser is shown on a socket of its own, opened by a ticket the session asks for, which works once within a minute, shows that one tab and no other, and closes once the card does or the session ends. A connector's app there can't propose a message, since the person writes to the bot in Telegram.

  What it is sent of the bot is what the panel shows: its name, title and face, its state, whether Stop ends something, and whether its browser is on. Not its suggested reply, which is words of its conversation, nor its job, model or settings.

  A session never reaches Settings, devices, pairing, a secret other than the one a card asks for, another bot, a room, or the bot's conversation in the apps beyond the cards it waits on there. The main socket refuses a session's ticket, and the view's ticket opens nothing else.
- **Where the page is.** The server's `publicOrigin` when it is https, otherwise its Tailscale route ([0117](0117-reach-from-anywhere-through-tailscale-serve.md)). Telegram is given that address, a tailnet machine's name with it, and Settings → Telegram says so. With neither, the server shows no Mini App: no menu button, no button under a card, and Settings → Telegram says what is missing.
- **Framing.** Telegram Web shows a Mini App in a frame, so only the Mini App's page, and the frames it opens (an app, a connector's app, a visual), may be framed, and only by `https://web.telegram.org`. Every other page keeps `frame-ancestors 'none'`.
- **No script of Telegram's.** The page reads `initData` from the address Telegram opened it with, and speaks Telegram's events through a bridge of its own. It loads nothing from telegram.org, so no third party's script runs with the session.

## Consequences

- A Telegram token that leaks reaches no more than it did: it can still read that bot's chat on Telegram, but it can't open a session.
- An `initData` is a bearer proof for an hour. It lives in the page's address, which the page sends only to J3 Bots, but a copy of it opens a session for that hour. The session is still only the bot's, but it can answer the cards the bot waits on: give the bot a value it asks for, which no request reads back, and see and take the tab of a step in its browser while that card waits.
- Nothing the person types in Telegram carries a secret: a value goes only into the Mini App's page, to the server, as in the apps.
- A Tailscale route opens only on a phone in the same tailnet. Telegram itself never fetches the page (**Assumed**): it opens on the phone, in Telegram's web view.
- What the panel offers is a list of its own, which grows only by adding a request to `MiniAppRpcs`.

## Alternatives considered

- **The Mini App as a paired device.** Every request J3 Bots has would then sit behind `initData`, for a page that needs a handful.
- **The main socket, with a list of requests a session may make.** The list would be checked on every request of every socket, and a request that names its bot in its payload would need its own check that the bot is the session's. A socket that serves only the Mini App's requests can't be given another.
- **Checking only the HMAC.** It proves the token, which more than Telegram holds.
- **Telegram's `telegram-web-app.js`.** A script from another origin would run in the page with the session.
