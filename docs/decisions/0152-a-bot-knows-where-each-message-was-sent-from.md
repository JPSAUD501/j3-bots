# 0152: A bot knows where each message was sent from

**Status:** Accepted for 0.23.

## Context

A person writes to a bot from several places: the Android app, the desktop app's main window or its quick access, a browser, a reply from an Android notification, Telegram. Each paired device has a name the person gave it, and a computer or a phone whose link is on lets bots use it (`computer_*`, `phone_*`, [0148](0148-links-are-on-by-default-for-every-bot.md)).

Until 0.23 a bot did not know where a message came from. "Open this here", sent from the desktop app on one of the person's computers, left it to guess which computer "here" was, or whether it could reach one at all.

## Decision

**Each message of the person's tells its bot where in J3 Bots it was sent from and from which paired device, with which tools reach that device now. Only the bot reads it.**

- **The device is the server's word.** It is the device the socket that sent the message belongs to, or the phone whose link brought the reply. A client never names a device: what it could claim, another client could claim too.
  - Its id is the one the computer and phone tools take: a desktop app's computer link and a phone's link authenticate with that same device's credential (`apps/server/src/computer/LinkSocket.ts`, `apps/server/src/phone/LinkSocket.ts`).
  - The desktop app that hosts the server is the device it signs in as on this computer.
  - A browser is the device of its own pairing, by its name. The server does not guess which computer it runs on.
- **The place is the client's word**, `via` on `message.send`: `android`, `desktop`, `quick-access` or `web`. The server says `notification` for a reply from a notification and `telegram` for a message from Telegram, which names no device. A place is information, not authority: a client that names the wrong one misleads only its own person's bot.
- **It is kept on the message entry** (`sent_via`, `sent_device_id`), apart from the body clients read, so no client is sent it. A message that waits, goes with others or is sent again keeps its own. Messages from before have none, and the envelope then says nothing.
- **The envelope writes it as attributes** of `<message from="user">`: `via`, `device`, `device-name` and `reaches` (`computer`, `phone`, both or `none`), reach worked out as the envelope is written. One paragraph of the base prompt says what they mean, as information, with no rule on what to do with it.

## Consequences

- **"Open this here" names a computer.** A bot uses the device the message came from, and knows before offering whether its tools reach it.
- **The base prompt grows by one paragraph.** Its word budget goes from 3,000 to 3,050. Nearly every message carries these attributes, so explaining them once in the base prompt costs less than a line in every envelope.
- **A change of device shows.** Two messages carried in one wake each say their own, so a bot sees the person move from the computer to the phone.
- **An older client** names no place, and its messages still name their device.

## Rejected

- **The telemetry hello's surface** (`telemetry.hello`). It is the same list of places, but it is usage data: off when the person turns usage data off, and a different concern. The client says its place on each message instead.
- **The device in the client's request.** The server already knows it, from the socket, and a client could name another.
- **Where the person is now.** Which device they hold or look at is presence, not where a message came from, and is not built.
- **Keeping it in the message's stored body**, which every client is sent. Nothing changes for the person, so no client is sent it.
