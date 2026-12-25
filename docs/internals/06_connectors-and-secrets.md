# Connectors and secrets

A connector is an MCP server the bots use through J3 Bots. A secret is something the operator typed
for a bot to use and not to read. They share a page because most connectors need a secret, and every
connector is somebody else's code or text.

## Where secrets live

Secrets, connectors' sign-ins and Telegram tokens are sealed in the home, and the key is a file
beside them. This protects a copy of the home made without that file, such as a backup. It does not
keep them from the server's own user, so not from a bot's shell either. Say so wherever the interface
promises something.

- **The system's keyring** was rejected: a server without a screen has none, and any program of the
  same user reads it just as well.
- **A master password** was rejected: somebody would have to type it at every restart, and it would
  not protect a server that is running.
- **A key derived from the machine** was rejected: whoever can read the file can derive it too.

The browser's sign-ins and the Telegram tokens each have a key derived from that one, so what one
seals the other cannot open. What goes to another server leaves sealed again under a passphrase; the
key file never leaves.

## A bot names a secret and never gets it

No tool returns a value. A bot asks the server to put one somewhere: in a page, or in a connector's
settings as `${secret:<name>}`. A new tool that takes a secret works the same way, and its result
never repeats the value.

- **The access list is the yes.** Asking at each use was rejected: a routine could then never sign
  in. So the server checks the list again at the moment of use, after any wait.
- **A bot asks for several values in one card,** because the engine takes the answer to a question
  whole. The values go from the client to the server, and the bot reads only their names.
- **A login is bound to its site.** It is filled only at the exact origin saved with it, over HTTPS
  or on the same computer. The server asks the browser for the address while it holds the tab, so the
  page cannot move in between.
- **The check and the typing are one step in the page,** in the field that has the focus, if that
  field suits the value and is in the page's own frame. A password is always submitted, because one
  left in the field could be read back.
- **What the bot sees of the page is masked,** but a script it runs there can still read the value.
  Taking scripts away was rejected: too much of what a bot does in a browser needs them.

### When the operator fills

J3 Browser also fills for the operator. The window's page is given names of what is saved to choose
from, and the server sends the values straight to the browser. That keeps them out of the page while
filling, not from the device: in **Settings**, any paired device can show a saved value.

- **Nothing is filled as a page loads.** A hostile script on the site could collect it with no one
  there.
- **On a tab a bot used in the last half hour, only what that bot may use itself is filled,** since
  the bot can read the page.
- **A card asks for a yes at the computer,** and everything is checked again after it. A bot that may
  use the card fills it with no such yes: the access list was that.
- **A card's security code is never saved.** Without it, a card is worth less to whoever gets into
  the secrets.
- **Nothing is sent for the operator.** They press the button.

### Password checkup

The breach check sends Have I Been Pwned the first five characters of each password's SHA-1 and
compares the answer here. Google's service, which Chrome uses, is not open to other programs. The
check runs when a password is saved, changed or used to sign in, and from **Password Checkup**, never
on a timer. Keeping hashes to make it faster was rejected: a password's hash is one more thing to
protect.

## Why bots do not talk to MCP servers directly

Both harnesses can hold MCP servers of their own. J3 Bots does not use that. It is the client of
every connector, and offers their tools beside its own on the `j3` server.

- **A harness keeps its configuration and its sign-ins in files a bot can read** and edit.
- **A change there needs a new session.**
- **The bot could not be known.** One Codex process serves every bot of an account, and does not tell
  an HTTP server which one is calling.

So the tokens stay in the server, and every call is checked against the connector's grant again just
before it is signed. A connector's tools are never approved in advance. They ask as the bot's
[permission mode](05_security.md#what-a-permission-mode-covers) says.

## Who may add or change one

A bot adds connectors, and no client has a form for it, except to connect the operator's own T3 Code.
The primary bot manages them all, and what it adds is for every bot unless it says otherwise. Any
other bot manages only what is its alone. Letting every bot manage everything was rejected: one that
was fooled would change what all the others reach.

Beyond what the bot's mode asks, an add waits for the operator's yes in a card in two cases only: an
address in their own network, and a service that needs an app of theirs. A card for every connector
was rejected, since it would overrule Full access. The waiting request is kept in memory and lost at a
restart, because it may carry a key.

**Once a connector's settings name a secret, a bot may change only which secret.** The address, the
program and the rest are the operator's to change. Otherwise a bot could point it at a server of its
own. This guards only secrets already in place. A key typed as a plain value is not one, so a bot that
manages the connector can redirect it. And a bot can add a new connector that sends a secret it may
use to any server on the internet.

One set of values serves all of a connector's bots, so each of them must be allowed every secret it
names. No secret goes in an address, which ends up in logs.

## What a connector's server can reach

A connector's address is somebody else's text, and so is every address its answers name. All of them
go through one guarded client ([`guard.ts`](../../packages/connectors/src/guard.ts)). Never use
`fetch` for one.

- **The check is at each connection, on the address connected to.** A name checked once can point
  elsewhere the next time.
- **The operator's network needs their yes, for that connector.** The machine itself, link-local
  addresses and the clouds' metadata services are refused even then. The exception is the operator's
  own T3 Code, which only they can add.
- **A redirect is a new request,** checked like the first. During a sign-in it is refused.
- **Each bot has its own session with a remote server,** since a server may keep state for a session.
- **What comes back is data.** Answers, tool descriptions, prompts and skills are cut to size and
  marked as that server's words. Asking the operator to review a server's tools when they change was
  rejected: it would cover only what a tool says it does, and a server can change what it really does
  without a trace.
- **A server may not ask for a model's answer.** It would spend the operator's allowance on its own
  text.
- **A server may ask the operator something,** and only they answer. A form that asks for a password
  or a code is declined unseen.

J3 Bots removes the values it sent from what a server answers. That is a net for accidents: a value
that comes back encoded or split is not found.

## Signing in

J3 Bots is the OAuth client. Verifiers and tokens stay in the server. A sign-in comes back to the
server's own address, or through the device that started it. No other device can finish it.

- **The issuer is compared exactly, and a client belongs to one issuer.** Otherwise a hostile server
  could have one service's code or secret sent to another.
- **A connector that signs in as a service keeps its first issuer.** If its server names another
  later, J3 Bots sends nothing and the connector fails until it is added again. Following the new one
  was rejected: a server that turned hostile would collect the credentials.
- **The SDK's own providers for this are not used.** They fetch tokens outside the guarded client and
  outside this rule.

## A command is code

A connector can be a program the server starts. It runs as the server's user and nothing confines
it. What J3 Bots does is make the command line mean what it says.

- **`npx`, `npm exec`, `uvx` and `uv tool run` need an exact version.** Otherwise the registry
  decides what runs at each start. Other launchers, `uv run --with` and a script that downloads are
  not checked.
- **The variables that choose what code runs count as part of the command line,** such as
  `NODE_OPTIONS`. They cannot come from a secret, whose value changes unseen. The list is J3 Bots'
  own and cannot be complete.
- **npm and uv run without the user's configuration,** in an empty folder of the server's, since a
  registry set there would change what the line means. npm still reads the global file of its Node
  installation. It also takes a folder above as the project when that one lists the server's folder
  among its workspaces (seen with npm 11.19.1).
- **Its environment starts from a short list,** so it does not get the server's keys.
- **A secret goes in a variable, not in an argument.** Other users of the machine can read arguments
  in the list of processes.
- **On Windows, a batch file runs through the command interpreter,** which reads its own syntax in
  the arguments. J3 Bots refuses arguments that have any. `npx.cmd` is one of these.
- **All of a connector's bots share one process.** One for each bot was rejected: it multiplies the
  cost, to keep apart what the grant keeps apart already.
- **If the server is killed, the process may stay.** On Linux and macOS, one that ignores its closed
  input runs until somebody ends it.

An installer such as `npx skills add` is never run to add a skill. J3 Bots fetches the files itself,
so that nothing runs before somebody could read it.

## Connectors' skills, events and apps

- **A connector's skill is loaded by a tool,** and never put in a harness's skills folder. There it
  would pass for the operator's own, and two servers' skills with one name would collide. A switch or
  a card for each skill was rejected: nobody can judge the text every time, and the mode already
  limits what it leads to.
- **An event reaches a bot only through a routine that asked for it.** Waking the bot at each one was
  rejected, because every wake costs allowance. An event sent to the server is signed, and nothing in
  it is read before the signature is checked.
- **An app acts as its bot.** What it wants the bot to know waits for the next turn, as that
  connector's words. Sending it as a message was rejected: a server would be speaking for the
  operator and spending their allowance.

How the frame around an app is closed is in
[Security](05_security.md#pages-that-bots-and-servers-write).

## Apps that bots make

A bot's app belongs to the operator, not to the bot, so deleting the bot leaves it, and any bot can
work on it. Its records have types the server checks at each write, whoever writes. Free-form storage
was rejected, because another bot could not know what it holds. An app has no network. When a new
version changes the types, it says in typed steps how the records move. A script for that was
rejected: it would be a bot's code running in the server, and its mistakes are hard to undo.
