# 0154: The RPC socket deflates each message on its own

**Status:** Accepted for 0.24. Supersedes the socket half of [0105](0105-the-web-client-loads-what-a-window-shows-and-ci-holds-it-to-a-budget.md)'s Compression.

## Context

[0105](0105-the-web-client-loads-what-a-window-shows-and-ci-holds-it-to-a-budget.md) left the RPC socket uncompressed. It weighed a turn, about 19 KB, against `permessage-deflate`'s state per socket and the media and voice sockets that share the server's one WebSocket server. What a client waits on is not the turn, though. Opening a conversation, paging back, reconnecting and starting up each wait on one large frame: a roster of 23 KiB, a conversation's snapshot of 58 to 101 KiB, a page of history of 30 to 70 KiB, all JSON, which deflate takes to about a fifth. On a phone's link of 4 Mbit/s with 150 ms of latency, a 100 KiB snapshot is a quarter of a second of transfer on its own.

The server can run on a Raspberry Pi, where deflating costs more than on a laptop. A compressed channel that carries text an outsider chose next to a secret can also tell an observer of its sizes something about that secret (CRIME, BREACH).

## Decision

**The server deflates the messages of the RPC sockets, each on its own, at zlib's level 3, when the client offers `permessage-deflate`.**

- **Which sockets.** The J3 Bots socket (`/ws`) and the Mini App's (`/api/telegram/mini-app/ws`), which carry Effect RPC's JSON. The media, voice, phone, computer and page host sockets are not: they carry JPEG pictures, audio or small frames. `ws` takes the extension per server, not per path, so the listener removes the client's offer from an upgrade to any other path before `ws` reads it (`apps/server/src/listener.ts`).
- **Each message on its own.** `server_no_context_takeover` and `client_no_context_takeover`: no window is kept from one message to the next, in either direction. A message's compressed size depends on that message alone.
- **Only messages of 1 KiB or more.** Below that, deflate saves less than it costs.
- **Level 3.** On the bench's frames (a roster, four snapshots and four pages of history, 545 KiB of JSON), level 3 gives 19.9 % of the size at 61 MB/s, and zlib's default, level 6, 18.1 % at 32 MB/s, on an Intel i7-7700HQ under load. The default would double the server's work for 10 % fewer bytes.
- **Nothing to negotiate in the protocol.** Clients offer the extension on their own: Chromium (**Verified** with Chromium 151 against these settings, which it took; the desktop app's Electron 44 is **Assumed** to do the same), Node's `WebSocket` (**Verified** on Node 24, which the speed bench's server timings use), and OkHttp, under React Native's `WebSocket` on Android (**Assumed**: not observed on a phone). A client that does not offer it gets the messages as before. Protocol 11 is unchanged.

## Consequences

- **A client receives a fifth of the bytes.** A roster goes from 23 KiB to under 4 KiB, a 100 KiB snapshot to about 20 KiB. The wire budget still counts JSON as the socket writes it, before compression ([Performance](../operations/performance.md#the-wire-budget)).
- **The server spends CPU on every large message.** zlib deflates at level 3 at about 61 MB/s on the laptop above, under load: 1.7 ms for a 100 KiB snapshot. Through `ws`, an 80 KiB message reached the socket 2 ms later than uncompressed (2.6 against 0.6 ms). In the whole server, at a load average of 16 to 21 on its 8 threads, a snapshot's last byte left 1 to 12 ms later (medians of 40 reads of each of three snapshots). A Raspberry Pi 4 is taken to be 4 to 5 times slower at it and a Pi 5 1.5 to 2 times (**Assumed**, from typical single-thread ratios; not measured on a Pi): about 8 to 13 ms a snapshot on a Pi 4, 3 to 5 ms on a Pi 5. Over a phone's 4 Mbit/s the same snapshot arrives about 160 ms sooner, but over a home network of 100 Mbit/s only about 7 ms sooner: a Pi 4 on a fast local network opens a conversation a few milliseconds later than before.
- **Each RPC socket holds a deflate stream** of about 260 KiB while it is open (zlib's default window and memory level), and an inflate stream of about 40 KiB. Ten clients hold under 3 MiB.
- **What a client sends is limited after inflating.** `ws` applies `maxPayload` to a message's inflated size, so a small message that inflates past the limit closes the socket as a large one does.
- **A compression oracle needs more than this gives.** To learn a secret from sizes, an observer has to get text they chose into the same compressed message as the secret, many times over, while they watch the encrypted traffic. Without context takeover a message's size depends on that message alone, and each RPC message answers one call or carries one subscription's update. The messages that carry a secret, a pairing code (`pairing.start`) or a revealed secret (`secrets.reveal` and its siblings), answer the person's own call and hold nothing an outsider wrote; a device's token and its socket tickets travel only over HTTP. The messages that do carry text from outside (a stranger's Telegram message, a page a bot read) carry it next to the person's own words, so someone who could both place text there and watch the traffic could, in principle, test guesses about those words one message at a time. That is accepted: such an observer already sees when, and about how much, everyone writes.

## Rejected

- **Level 6, zlib's default**: twice the work for 10 % fewer bytes. On a 100 KiB snapshot that is about 7 ms more on a Pi 4, to save 2 KiB, which a phone's link carries in 4 ms.
- **Context takeover** (a window kept across messages). It shrinks a socket's later messages further, since they repeat the same keys, but makes each message's size depend on what came before, which is what an oracle needs, and keeps the window for the socket's life.
- **A smaller window** (`windowBits` 13, `memLevel` 7): about 3 % worse at level 3, to save about 160 KiB a socket. A server has few sockets.
- **Compressing every socket.** Pictures and audio do not shrink, and deflating them would delay the bot's browser view on small boards.
- **Compression inside the protocol** (a compressed RPC payload). It would need a new protocol version and a decoder in every client, for what the WebSocket extension already does.
