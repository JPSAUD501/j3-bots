# Architecture

J3 Bots is one server between its clients and an unmodified T3 Code server, the engine. The server
owns the bots and everything said. The engine owns the models' processes.

```text
 web        desktop        Android        Telegram
   \           |              |              |
    +----------+--------------+              | Bot API, polled
               | J3 Bots' contract           |
     +---------v-----------------------------v--+
     |              J3 Bots server              |
     +----+-------------------^-------------+---+
          | T3 Code's         | bots' tools | screen runs
          | client protocol   | (MCP)       |
     +----v-------------------+--+   +------v-------------+
     |  engine (T3 Code server)  |   | Claude Code, Codex |
     |  Claude Code, Codex       |   | with no tools      |
     +---------------------------+   +--------------------+
```

## The engine is used unmodified

J3 Bots pins one exact version of T3 Code, runs it with a data folder of its own on loopback, and
speaks the protocol T3 Code's own clients speak.

- **Not a fork.** T3 Code changes every day and takes no features from outside, so a fork would
  conflict each week and its changes could never go back.
- **Not its `/mcp`.** That is the documented way in, but it only answers requests. Showing a bot at
  work needs the event stream, and approvals need an answer.
- **Not the harnesses' own SDKs.** That is T3 Code's adapters, recovery and approvals, written
  again.

The client protocol is internal to T3 Code and changes without notice. The [exact
pin](03_engine.md#the-pin) is what makes it safe to depend on, and only `packages/engine-t3` knows
the protocol. The pin reaches the whole repository in one way: `effect` stays on T3 Code's version,
since T3 Code's schemas fail under a second copy of it.

## One server, and clients with no authority

Routines, rooms and messages between bots run with no client open, so an always-on J3 Bots process
exists either way. Clients that spoke to the engine beside it would each carry T3 Code's client
runtime, and every engine change would reach every one of them.

So a client speaks only J3 Bots' contract, sees no engine identifier, and decides nothing: it
renders state and sends intents. Web and Android share the logic in `packages/client-runtime`, not
components.

The desktop window shows the web build it carries, from `j3bots://app`, and calls the server
directly. The server answers CORS for that origin and its development twin, and for no other.

- **Loading the server's own page in the window** was rejected. Over plain HTTP it is not a secure
  context, so it loses Web Locks and notifications, and it would hand the preload bridge to whatever
  page the server serves.
- **Proxying through the main process** was rejected. It needs a second socket whose closes and
  errors match the browser's, and it hides the network failures that reconnecting relies on.

This rests on Chromium letting a secure custom-scheme page call a private address over plain HTTP.
It was checked on Electron 44.10.1 on Linux, not on Windows or macOS. Check it again when Electron
moves.

## A conversation is not a session

One engine thread per bot, with the thread as the conversation, is the obvious design, and it was
rejected. A thread costs more with every turn it holds, belongs to one AI account, and can be lost
with the harness's own transcript. A bot is meant to last for years.

The conversation is J3 Bots' data. The session is context that may be thrown away: on another AI
account, after a lost thread, or once it has run long. A new session starts from the bot's memory
and a digest of the conversation, so anything a bot must still know later belongs in its memory.

## Speech is a tool call

A bot speaks by calling a tool, such as `say`, `ask` or `message_bot`. The final text of its turn is
never shown, because the bot may have used it for notes.

- Taking the final message as the answer would leave no way to say "on it" before long work, to send
  two short messages, or to choose silence.
- `done` on a `say` closes the turn's delivery and never interrupts the run
  ([why](03_engine.md#traps-in-a-turn)).
- A turn the operator's message started that ends without closing its delivery gets one more wake to
  deliver it, and then a notice. Silence is allowed everywhere else.
- `message_bot` never returns the teammate's reply. The sender would hold a turn slot while the
  other works, and two bots asking each other at once would wait forever.

## J3 Bots owns every wake

The engine has scheduled tasks and messages between threads. J3 Bots uses neither, since they know
no rooms, no audience and no budget across bots, and a prompt they send carries the engine's own
note. Everything that starts a turn is a wake in J3 Bots' database, sent through one pipeline
([Turns](02_turns.md)). A new reason to wake a bot is a new wake, never a second way into the
engine.

A screen run (Helping Hand) is the one model conversation outside the engine. Its commands must run
as the model writes them. The engine holds streamed text back to the end of a paragraph, and with
tools the model would stop at each call. So the server runs Claude Code or Codex itself, with no
tools, and the desktop app acts on what it writes. It is not a turn: turn budgets do not count it.

## Memory is files

A bot's memory is Markdown in its workspace, so the operator can open, edit and back it up with any
tool. A vector store and database rows were both rejected because the operator could not open them.
Text search misses paraphrases; if that matters one day, build an index from the files. Anything
that runs as the operator can read them, so `remember` refuses what looks like a credential.

A bot edits these files with its own tools too, outside the server's locks. A client's edit
therefore names the revision it read.

## Boundaries

- **Files.** The server replaces a file in the home by writing a new one and renaming it over the
  old. It first checks that the folder, with links resolved, is inside the home. Use
  `Layout.writeFile`: bots can write in the home, and a link planted there would lead a plain write
  anywhere.
- **The host.** A bot can do what its permission mode allows, as the user the server runs as. J3
  Bots adds no sandbox ([Security](05_security.md)).
- **Usage data** leaves from the server alone, and the engine's own is off
  ([Security](05_security.md#what-leaves-the-machine)).
- **A diagnostics zip** passes every file through one scrubber, before anything is cut to size,
  since a secret cut in half no longer matches. If the secrets to look for cannot be read, there is
  no zip.

## How long old code stays

Code stays if the current release uses it, if a rollback to the previous minor release needs it, or
if a client or a server on the current protocol does. The rest goes, with its strings and its
comments. A removal that changes what someone sees is the owner's decision.

- Migrations stay for good: a home that skips releases runs every one it missed.
- What counts is the data a home can still hold, not the release that wrote it. An update does not
  rewrite old entries, so the reader of their oldest shape stays.
- Clients and server compare the protocol version for equality. Within one version a field may only
  be added as optional. Making an optional field required needs a new version, even when every
  server already sends it.
- Data a release can no longer read is refused with a line that says what to do. It is never
  destroyed.
