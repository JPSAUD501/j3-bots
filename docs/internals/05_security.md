# Security

[SECURITY.md](../../SECURITY.md) says who is trusted with what, which boundaries count, and what is
left open on purpose. This page says why the boundaries are where they are, and what a change to one
must not forget. Secrets and what bots reach through connectors are in
[Connectors and secrets](06_connectors-and-secrets.md).

One fact explains most of it: a paired device can put a bot in Full access, and that is a shell on
the host. So access to J3 Bots is worth as much as an SSH key.

## Reaching the server

A client is identified by a bearer token, never by a cookie. A page of another site therefore has
nothing to ride on. Keep it so: a cookie would make every route a cross-site target at once.

- **Wrong pairing codes lock pairing for everyone, right codes included.** The lock counts every
  source together, since behind a proxy or a tunnel they all have one address. The price is that a
  stranger can keep pairing locked; the operator lifts it from the host.
- **The pairing route takes only JSON.** A page of another site cannot send that without asking
  first, so it cannot spend the attempts for its visitors.
- **Over plain HTTP the `Host` header must be `localhost`, an IP address or the name in
  `publicOrigin`.** This is what stops DNS rebinding, where a page points its own name at the
  operator's machine. Over HTTPS the certificate already does it. Any IP address is accepted, since
  a page cannot rebind one. A stricter list was rejected: it protects nothing more and breaks the
  Android emulator's address.
- **A socket opens with a ticket for one use,** because a browser cannot put a bearer on a WebSocket
  and a token in an address ends up in logs.
- **Revoking a device closes what it has open.** A new kind of socket must close too, and its links
  must go in the same transaction.

### Private networks only

With `host` at `lan`, the default, the server listens on every IPv4 interface but serves only private
addresses. It refuses to start while the machine has a public one, and closes any connection whose
address *here* is not private, in case one appears later. The address a connection came from proves
nothing, since a router may rewrite it. A public address has to be named, and needs TLS.

The server the desktop app runs stays on loopback until **Use from your phone** is on.

- **Always listening on the network, and deciding at each request,** was rejected: it shows the
  pairing page to the network even when nobody wanted a phone.
- **A second listener for the phone** was rejected: two ways in, to keep equally strict.
- **Restarting when the network changes** was rejected: it stops the bots' work, and the check at
  each connection is enough.

### Tailscale

J3 Bots uses the operator's own Tailscale and its Serve. A tailnet name is answered only when the
connection comes from the machine itself, as Serve's does. From any other source, that name would be
one more a page could rebind.

- **Tailscale inside J3 Bots or its Android app** was rejected: another node to keep, and Android
  allows one VPN at a time.
- **Making the server's user Tailscale's operator** was rejected: every bot could then reconfigure
  it.
- **Funnel** was rejected: it puts the pairing page on the internet.
- **Putting back a route the operator removed** was rejected. They removed it.

## The host's own way in

`j3-bots` reaches the server through a Unix socket in the home. There is no token: whoever can open it
is already the server's user. That is why the server refuses to start on a home that another user
owns or can read. Do not turn that into a warning. Windows has no such socket, because Node would make
it a named pipe, which another user could open or take first.

The desktop app hands the server it starts an inherited pipe, on every system, and gets its device
token through it.

- **A pairing code sent over loopback** was rejected: it meets the pairing lock, and would need a
  way around it.
- **A route that trades a one-time secret for a token,** as T3 Code does, was rejected: a route that
  makes credentials would sit on the port the network reaches.
- **A token in a file** was rejected: it is a key left lying in the home.
- **Checking which user is behind a local connection** was rejected: it works only on Linux, and is
  easy to get wrong.

## Who a bot obeys

Only the operator instructs a bot, from a client, their linked Telegram account, a room they write in
or their own screen. A routine's saved instruction stands for them, on exactly what it says. How the
rest is marked as data is in [Prompts](07_prompts.md#text-from-elsewhere-is-never-an-instruction).

Marking only helps a model decide well. These hold even when it does not:

- **No tool grants an approval or raises a permission mode.** Do not add one, for the primary bot
  either.
- **A teammate's message lends no authority.** The bot that reads it uses its own mode, connectors and
  secrets. It may still believe a request the operator never made, so making a bot, starting a room
  and setting the operator's name need a turn in which the operator spoke.
- **"The operator agreed" is never a parameter.** A bot that was fooled would set it. Where the
  operator's yes matters, the server gets it from a card.

## What a permission mode covers

The mode is the engine's: J3 Bots passes it on and the harness enforces it. J3 Bots' own tools are
approved in advance, one by one by exact name. Approving the whole `j3` server was rejected, because
connectors' tools are on it too, and a bot would then send and delete unasked even in Supervised.

- **A tool that reaches past the bot's own work asks,** as the mode says: connectors, skills, a
  command on a linked computer, a change on a linked phone. **A tool that does not say `asks: true`
  where it is [defined](../../packages/prompts/src/tools.ts) runs unasked in every mode,** and nothing
  warns you.
- **A second question of J3 Bots' own** on top of the mode was rejected. In Full access it would
  overrule what the operator chose.
- **Lowering a mode is not a stop.** J3 Bots starts no turn until the session has the new mode, but
  running work keeps the old one, and so does a turn the engine starts by itself meanwhile. To be
  certain, stop the bot.
- **A bot on the operator's screen is outside the mode,** since it does not run in the engine.

## The channel of the bots' tools

A harness starts a small bridge program that carries each call to the server over loopback. Every
call is signed with a key made at each start and held in memory. The bridge gets it through its own
entry in the harness's configuration and not the harness's environment, which every command of a bot
would inherit. A bot's shell can still read that file, so the key keeps out other users and web
pages, not bots.

What a call may do comes from the turn it is matched to, never from what it says about itself. On
Claude Code a call the operator declined is refused by the server too. On Codex the engine does not
say which call a question is about, so until the turn ends the server cannot tell.

## Pages that bots and servers write

A visual, a connector's app and a bot's app are somebody else's code beside the client's token. Each
runs in a sandboxed frame with no origin, under a policy with no network; a connector's app may reach
only the public hosts its server declared.

- **The guard script runs before the page's own.** Chromium applies no content policy to WebRTC, so
  the script removes it, along with the ways to open a fresh frame that would bring it back.
- **On the web, the frame loads from an address and not from `srcdoc`,** which would inherit the
  client's own policy. On Android it is the other way round: a WebView's page has no sandbox of its
  own, and `sandbox` in a `<meta>` policy does nothing, so the page is put in a sandboxed `srcdoc`
  frame inside it.
- **An origin for each app** was rejected for now: it needs a second host name on every server. Apps
  that need their own storage do not work.
- **Letting a connector's app write to the clipboard** was rejected: it could leave a command there
  for the next paste into a terminal.
- **What was tried is Chromium.** In Chrome 151 and Electron 44, a visual stuck in a loop stalled
  the others and left the client responsive. Firefox and Safari have not been tried.

An app's call is its bot's call: it needs the same grant, checked each time, and the operator's yes
unless the bot has Full access.

## A linked phone or computer

A link belongs to a device and serves every bot. Choosing which bots or folders may use it was
rejected, because it looks like a limit and is not one: a bot that may run any command can read any
file. Switches for each ability were rejected because they would disagree with Android's own.

- **The switch is on the device.** No other client can turn a link on.
- **The phone never asks at each call.** A routine could then never use it. Android's permissions
  and the bot's mode decide.
- **Notifications come over J3 Bots' own link.** Firebase, Expo's service, UnifiedPush and a relay
  of the project's were rejected: each puts somebody else in the path of every notification, and
  Firebase would also need its key on every server.

## A bot on the operator's screen

It exists only while the operator is there, and that is its main protection. So the app at the
computer decides whether each command runs, not the server. When the operator clicks or types, the
bot waits, then looks again instead of going on with a plan made for another screen. Stop, Escape
twice, a locked or sleeping computer, or a lost link ends it, without needing the network.

- **The computer link was not reused.** It works with nobody there.
- **Holding the pointer for a whole request** was rejected: the operator has to be able to take it
  back by touching it.
- **Pictures travel only over HTTPS or on the same computer,** and none is taken while a private
  window of J3 Browser is in sight.
- **When the operator takes up a bot's offer, the request is still the bot's words,** which may come
  from something it read. The bot is told so.
- **No picture or sound is kept,** in a file or a log. What was asked and what the bot said it did are
  kept, for the bot to read later.

## Telegram

Telegram can see what passes through it, so a secret is never asked for or shown in a chat. A card
opens the Mini App instead, which talks to J3 Bots directly.

A Mini App is let in by Telegram's own signature as well as the one made with the bot's token.
Checking only the second would let whoever has a leaked token pose as the operator. Its session is
tied to one bot, and no request it can send names another. Keep it so when you add one.

## What leaves the machine

- **Usage data is typed so that content does not fit.** An event with free-form properties was
  rejected: sooner or later somebody puts text in one. So were an SDK in each client, session replay
  and feature flags. An error report carries the error's type, a code from a fixed list and where in
  J3 Bots' own code it happened, never its message, which may quote anything. Clients hand reports to
  the server, which checks them again. What is sent is in [Usage data](../product/usage-data.md);
  change it in the same pull request.
- **A diagnostics file is made for the operator to send.** J3 Bots never sends it. Letting them
  choose what goes in was rejected: nobody can judge what is safe line by line, so the scrubber has
  to be enough.
- **An export copies the whole database, then deletes what belongs to this server.** A new table that
  names a device or holds a credential goes along unless
  [`copyDatabase`](../../apps/server/src/transfer/Export.ts) deletes it. Copying the data folder was
  rejected, because the engine's own sign-ins and device tokens are in it.
- **A bot's template is built from named fields,** never by filtering a whole bot, so a new field does
  not travel by accident ([template.ts](../../packages/contracts/src/template.ts)). Its memory stays
  out. Its routines arrive paused.

What a copy trusts in an update is in [Updates](13_updates.md#what-a-copy-trusts), and how the key is
kept in [Releasing](../operations/releasing.md#the-signing-key).
