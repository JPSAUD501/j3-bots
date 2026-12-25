# Security policy

The latest release is the supported one: a fix ships in a new release, not as a patch to an older
one. Reports about the code on `main` are welcome too.

## Reporting a vulnerability

Report it privately through GitHub: open the repository's **Security** tab and choose **Report a
vulnerability**. Please do not open a public issue, pull request or discussion for it.

Say what is affected, how to reproduce it, and what an attacker gains. Use fictitious hosts,
addresses and data in what you send.

This is a project maintained in spare time. Reports are answered on a best-effort basis, there is no
bug bounty, and a fix ships when it is ready; you will hear whether the report is accepted, and you
are credited in the fix unless you ask not to be.

### In scope

The code in this repository:

- the J3 Bots server and its `j3-bots` command (`apps/server`);
- the web, desktop and Android clients (`apps/web`, `apps/desktop`, `apps/mobile`), and the Chrome
  extension (`apps/chrome-link`);
- the packages under `packages/`, including the engine adapter and the client contract.

What the design accepts on purpose is listed [below](#intended-not-vulnerabilities). A report that
something holds less than this document says is in scope.

### Out of scope

- T3 Code, the agent harnesses it runs (such as Claude Code and Codex) and the model providers:
  report those to their own maintainers. How J3 Bots uses them is in scope.
- Anything that needs the operator's own user on the host, which the design trusts fully: that user
  can already read the database and every bot's files.
- Denial of service by someone who can already reach the server, beyond what the documentation
  promises. Locking pairing with wrong codes is expected, and the operator lifts the lock from the
  host.
- Findings from automated scanners without a way to exploit them.

## The model in one paragraph

One operator runs one server, and it runs bots that hold a shell as the server's own user. **A bot
is not sandboxed.** Its permission mode decides what it asks about first, and in Full access that is
nothing. So whoever can act as the operator can run code on that machine, and the first boundary is
who that is: a device the operator paired, or the Telegram account they linked. The second is that
text a bot reads never counts as the operator's word. Everything else limits what J3 Bots keeps,
shows or sends, not what a bot's shell can reach. If the machine holds keys or data you care about,
run J3 Bots [as a user of its own](docs/user/install.md#choose-who-the-bots-run-as).

## Principals

| Principal                          | How it gets in                                                         | What it may do                                                                                           |
| ---------------------------------- | ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Operator's device                  | A pairing code, one use and five minutes, then a bearer token          | Everything the clients can, giving a bot Full access included                                            |
| Operator's user on the host        | The files, and the admin socket behind `j3-bots`                       | Everything                                                                                               |
| Linked Telegram account            | A link begun in a paired client; it counts as a device                 | Talks to the bots that have a Telegram bot, and answers their cards, in private chats only               |
| Telegram Mini App                  | Telegram's signed proof that the linked account opened it, for one bot | That bot's cards, panel, apps and the tab a card waits on; never another bot, a room or Settings         |
| Phone's or computer's link         | The device's own token, on a socket of its own                         | Carries out what any bot asks of that device, while the link is on                                       |
| Bot                                | The engine runs it as the server's user                                | What that user can, asking first as its permission mode says, and what J3 Bots' own tools do             |
| Bot on the operator's screen       | The operator starts it at that computer                                | Anything the mouse and the keyboard can do there, whatever the bot's permission mode                     |
| Teammate's message                 | The bots' own message tool                                             | Asks. The bot that reads it decides, and acts with its own authority                                     |
| Web page, file, tool result        | A bot reads it                                                         | Nothing. It is data                                                                                      |
| Connector's server                 | A bot adds it, or the operator adds their own T3 Code                  | Answers calls, and what it says is data. One started by a command is code that runs as the server's user |
| Visual, connector's app, bot's app | A client draws it in a frame with no origin                            | Asks the client for what its kind allows; never reaches the client's page or its token                   |
| Webhook or event sender            | A secret address; for a connector's events, a signature too            | Starts the one routine it belongs to. What it sends is data                                              |

## A real finding crosses one of these

1. **Becoming the operator.** Pairing a device or using its token without the operator. Reaching the
   admin channel or the server's private state from the network, from a web page or as another user of
   the host. Acting as the linked Telegram account without being it.
2. **Text obeyed as the operator's.** Text that closes its block in what a bot is given, or reaches it
   outside one. An approval or a permission mode that anything but the operator can grant.
3. **A secret where the design hides it.** A value, a token or a pairing code in what J3 Bots itself
   puts in a bot's context, a conversation, a log, an error or a diagnostics file.
4. **A frame that escapes.** A visual, an app or a page in J3 Browser that reaches the client's page,
   its token, the desktop app's bridge or another frame's channel.
5. **A connector that reaches further.** An address or a sign-in that leads J3 Bots into the
   operator's network without their yes. A bot that uses a connector or a secret it was not given.
6. **An update the release key did not sign,** installed by the server, the desktop app, the Android
   app or the install script.
7. **Usage data that carries content.** Anything the operator wrote, named or owns, in an event or an
   error report ([what is sent](docs/product/usage-data.md)).

## Intended, not vulnerabilities

### A bot and the host

- Nothing isolates one bot's files from another's, or a bot from the server's user. A bot's shell can
  read the secrets together with their key file, the browser's sign-ins, the Telegram tokens, the
  engine's token, the key that signs its tools' calls, and an AI account's key. Only a harness that
  denied that shell the server's home would close this, and neither harness gives J3 Bots one yet.
- A bot can write into another bot's session with T3 Code's own `t3_thread_send`, around J3 Bots'
  limits on teammates' messages, when that session's mode is no broader than its own. So a bot without
  the browser can ask one that has it to use it. (Read in the source of T3 Code 0.1.16.)
- A bot in Full access adds a connector that runs as a command with nobody asked, as it runs any other
  command.
- A changed permission mode takes effect once the running work ends, and a turn the engine starts by
  itself before then keeps the old one. Stopping the bot applies it at once.
- In Auto, the reviewer is the provider's, and so is its judgment. An AI account's launch options can
  loosen what its bots ask about.
- On a Windows computer that runs the bots, Codex offers every bot on it the skills in the operator's
  own `.agents\skills` (Codex 0.171.0; [#168](https://github.com/JPSAUD501/j3-bots/issues/168)).
- A provider that a later engine adds and turns on by itself would run on the operator's own setup
  until J3 Bots turns it off. Each engine upgrade checks for one.

### What a bot reads

- Prompt injection is made harder, not solved. The bot is told what is data, and a model can still be
  persuaded; a persuaded teammate can pass the request on as the operator's. The permission mode is
  what bounds the damage.
- On the operator's screen even that is missing: text in a picture cannot be fenced off, and what the
  bot is told to ask first is a prompt, not a lock. What bounds it is the operator watching: the bot
  waits while they use the mouse or the keyboard, and Stop ends it. A word heard wrong can also have
  it do another thing.
- Pictures of that screen go to the bot's AI provider. While the bar's microphone is on, all it hears
  goes to OpenAI, or phrase by phrase to the dictation provider. Pictures then go before the
  operator asks for anything, with their words and, on Windows, the names of what can be pressed in
  the app in use.

### Devices

- A compromised paired device has the operator's authority until it is revoked.
- Whoever sees a pairing QR code can use it first, and whoever reaches the server can keep pairing
  locked with wrong codes.
- Over plain HTTP, whoever can read the network can read a device's token.
- A browser keeps its device token in the clear, and every client keeps drafts and a copy of recent
  conversations in the clear. Whoever can read the browser's profile or the app's files has them.
- A linked computer or phone serves every bot. A command on a linked computer runs as the operator's
  own user, with no sandbox. A desktop app connected to a server elsewhere has its link on until the
  operator turns it off there.
- Telegram can read every message that passes through it. The proof it gives a Mini App lets in
  whoever copies it, as that bot's Mini App, for an hour.
- On Linux without a keyring, the desktop app's device token and J3 Browser's cookies are obscured,
  not encrypted. The app says so about its token.
- Notification previews are on until turned off, and a locked phone shows them as its own settings
  say. One already shown can stay after the conversation was read elsewhere.

### Secrets and connectors

- A bot allowed to use a login can read the value back out of the page with a script. This is
  accepted, to keep page scripts for bots. A user name or a one-time code can also land in the
  wrong text field of the right site.
- A bot allowed to use a secret can add a connector that sends it to any server on the internet.
- A connector started by a command is not confined, its arguments show in the host's list of
  processes, and the checks on what it runs have limits
  ([Commands](docs/internals/06_connectors-and-secrets.md#a-command-is-code)).
- What a connector's server does with what bots send it is that server's to answer for. Its app can
  imitate J3 Bots' own lines, and runs its server's tools without asking for a bot in Full access.
- Another program of the operator's user can take the address a sign-in returns to. The code it gets
  is useless without the verifier, but the sign-in may not finish.
- An ordinary webhook has no signature. Its address is the credential.
- A connector call declined on Codex can still be made, until its turn ends, by something that holds
  the key the bots' tools sign with, which a bot's shell can read.

### Pages and frames

- A visual or an app can name a host in a `preconnect` or `dns-prefetch` hint, and Chromium checks no
  policy for those (read in its source). It could tell that host it was shown; nothing comes back.
- A visual can send its own frame to another address of the server, and learns nothing from it. One
  stuck in a loop stalls the visuals that share its renderer process. On Android, one that navigates
  while it loads leaves the WebView's error page in its place.
- A theme's CSS, once the operator applied it, can hide or invent text outside Settings. It loads
  nothing.
- In J3 Browser, a tab's red dot says what the page was given, not whether it still captures. The
  stricter rules for a tab a bot drives wait at most five seconds for the desktop to hear of it, and
  then the bot's work goes on without them. A page may notice that its notification was read (assumed,
  not checked). The browser's link to the server never uses the system's proxy.

### Releases

- Desktop builds carry no publisher's signature, so a first install is trusted as far as the page it
  came from. Updates after it are checked against the release key.
- A nightly is signed with no review: what reaches `main` reaches every server and app on that channel
  the next day.

## Where enforcement lives

- Devices, codes and tickets: [Devices.ts](apps/server/src/devices/Devices.ts),
  [DeviceAuth.ts](apps/server/src/auth/DeviceAuth.ts)
- What the network reaches: [http.ts](apps/server/src/http.ts),
  [Network.ts](apps/server/src/system/Network.ts),
  [Tailscale.ts](apps/server/src/tailscale/Tailscale.ts)
- The host's side: [AdminSocket.ts](apps/server/src/admin/AdminSocket.ts),
  [Home.ts](apps/server/src/home/Home.ts)
- What is data to a bot: [envelope.ts](packages/prompts/src/envelope.ts),
  [nonce.ts](packages/prompts/src/nonce.ts), [text.ts](packages/prompts/src/text.ts)
- Bots' tools, and which run unasked: [ToolEndpoint.ts](apps/server/src/tools/ToolEndpoint.ts),
  [Management.ts](apps/server/src/tools/Management.ts), `preApprovedTools` in
  [browserTools.ts](packages/prompts/src/browserTools.ts)
- Secrets: [apps/server/src/secrets](apps/server/src/secrets),
  [fill.ts](packages/browser/src/driver/fill.ts)
- Connectors: [guard.ts](packages/connectors/src/guard.ts),
  [Connectors.ts](apps/server/src/connectors/Connectors.ts),
  [connectors/oauth](apps/server/src/connectors/oauth)
- Frames: [visual.ts](packages/contracts/src/visual.ts),
  [connectorApp.ts](packages/contracts/src/connectorApp.ts), `PAGE_GUARD` in
  [the clients' visual.ts](packages/client-runtime/src/presentation/visual.ts)
- Telegram: [webApp.ts](packages/channel-telegram/src/webApp.ts),
  [Telegram.ts](apps/server/src/channels/telegram/Telegram.ts)
- A bot on the operator's screen: [run.ts](apps/desktop/src/screen/run.ts)
- Updates: [verify.ts](packages/release/src/verify.ts), [install.sh](scripts/install.sh)
- Usage data: [telemetry.ts](packages/contracts/src/telemetry.ts),
  [Telemetry.ts](apps/server/src/telemetry/Telemetry.ts)

## How to audit and triage

- Start from a principal with less than the operator's authority, and show the path to more.
- A path that begins in a bot's shell, or in a program that already runs as the server's user, crosses
  nothing. The same path from a web page, another user of the host or the network does.
- When a boundary here changes, change this file and the page that explains it in the same pull
  request: [Security](docs/internals/05_security.md) or
  [Connectors and secrets](docs/internals/06_connectors-and-secrets.md).
