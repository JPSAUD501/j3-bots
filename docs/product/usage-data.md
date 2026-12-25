# Usage data

J3 Bots sends anonymous usage data so the people who build it can see how it is used, how fast it runs and where it fails: which harnesses and models bots run on, whether their turns finish and how long you wait for them, which errors J3 Bots meets, whether updates land. It is on until you turn it off. Nothing you wrote, named or own is ever part of it.

## Who sends it

Only your J3 Bots server sends it, to J3 Bots' project on PostHog (`us.i.posthog.com`). The web page, the desktop app and the Android app tell your server a few things only they see, such as that What's new was opened, how long the desktop app took to update or that they met an error; they never send anything anywhere else.

T3 Code, the engine J3 Bots runs, has analytics of its own. J3 Bots always turns them off, whatever else you set.

## What is sent

Each event is one of a fixed list, and each of its details is one word from a fixed list, a yes or no, a count, a time, a version number or a place in J3 Bots' own code:

| Event | When | What it says |
| --- | --- | --- |
| `server.started` | The server starts | How long the start took |
| `install.active` | Once a day while the server runs | How many bots, active rooms, routines turned on and connectors you have, each as `0`, `1`, `2-3`, `4-10` or `11+` |
| `client.connected` | A device connects, once a day per device (again after the server restarts) | Only what every event says |
| `message.sent` | You send a message | In a bot's conversation, its Telegram conversation or a room; whether it mentions, replies, quotes or carries files |
| `turn.finished` | A bot's turn ends | The harness, the model by its public name, such as `claude-opus-4-5` (`custom` for any other, a gateway's included), the effort, what woke the bot, how the turn ended and why it failed, how many seconds it took, and where the wait for the bot's first word went after you wrote: in J3 Bots, in starting the turn, in the model |
| `bot.created`, `room.created` | A bot or a room is made | The harness, or the number of members as a rough count; whether from a template; whether you or a bot made it |
| `routine.ran` | A routine's run ends | Whether it said something, stayed silent, failed, was skipped or stopped |
| `connector.added`, `connector.removed` | A connector is added or removed | From the catalog or your own; once removed, whether it had an app |
| `connector-app.shown` | A connector's app is shown | In the reply, full screen or pinned |
| `update.applied` | The server runs another release, or an update failed | The versions, the kind of failure, whether the server updated by itself, and how many seconds the download, its check, the install, the restart and the whole update took |
| `app.updated` | The desktop app restarted into a newer version | The versions, whether it updated by itself, and how many seconds the download, its check and the restart took |
| `harness.prepared` | J3 Bots' own copy of Claude Code or Codex is installed or updated, or that failed or was cancelled | Which of the two, whether it was a first install or an update, how it ended and the kind of failure, and how many seconds it took |
| `feature.used` | What's new is opened, a message is dictated, or a message goes with a screen recording | Which of the three |
| `request.failed` | Something you asked for was refused | The kind of refusal and its code, never its message |
| `$exception` | J3 Bots meets an error it did not expect | What [an error says](#what-an-error-says) |
| `process.ended` | A part of J3 Bots closes when it should not, told once it runs again | Which part, whether it crashed, froze, ran out of memory or was cut off, and roughly how long it had run |
| `engine.ended` | T3 Code, which runs your bots, stops or does not start | Whether it closed, froze, took too long, found its port taken or is another version; roughly how many turns were running, and how long it had run |
| `rpc.timed` | Every six hours while the server is used, and as it stops | How many requests from your apps took up to 50 ms, up to 100 ms and so on: all of them, then the kinds that were slow, by name, such as `message.send` |
| `client.timed` | An app measured itself | Which thing it measured, such as opening, and how many milliseconds it took |

Every event also says which J3 Bots and engine versions run, the system family (Linux, macOS, Windows, Android), the processor family, and how the server runs (a service, the desktop app, by hand). An event a device caused also says which kind of device (web, desktop, quick access, Android), its system family and the J3 Bots version it runs.

Your install and each of your devices are told apart by a random number, made on that machine and sent only scrambled (as a SHA-256 hash). PostHog is told to make no profile and to look up no place from where the data came from. It writes the IP address an event came from on an event that names none, so every event names `0.0.0.0`.

### What an error says

Its type, such as `TypeError`, or `other` for a type that is neither J3 Bots' own nor one that JavaScript, the browser, Node or Android gives; its code when it has one from a fixed list, such as `ENOSPC` for a full disk; and the places in J3 Bots' own published files it went through, such as `server/bin.mjs:812:14`, which we read back to a line of [the source code](https://github.com/JPSAUD501/j3-bots). Never its message. In the Android app's own Kotlin, a place is the name of a part of J3 Bots' code, such as `android/PhoneLinkService`, with no line. A place in anything else is left out and only counted. Your server checks both again for an error one of your apps met.

An error that keeps happening is told at once, then about once an hour with roughly how many times it happened, however often the server starts again meanwhile, and an install sends at most 50 of these a day. Only a server whose database takes no write, as on a full disk, forgets at a restart what it told. When an error closes the server, what it will say waits in `state/crash.json` in J3 Bots' folder until the next start, which sends it, or deletes it while usage data is off. An app holds at most five of its own errors on your device until your server says whether usage data is on, and deletes them unsent when it is off.

## What is never sent

Messages, names, memory, files, where J3 Bots or your files are on your machine, addresses, hostnames, emails, device names, ids of your bots, rooms or conversations, secrets and logins, what a connector or an app shows, and the message of any error. PostHog receives your server's IP address, as any site you open does; every event names `0.0.0.0`, so the address is not written on it. Every event is checked against its fixed list before it leaves, and anything that does not fit stays on your machine.

## See what is sent

In Settings → About, under **Privacy**, **See what is sent** lists the last 100 events your server sent. Open one to read all of what left. An app older than your server leaves out errors and times there: update it, or open the web page, to see everything. A diagnostics zip you download there holds them too, with whether usage data is on.

## Turn it off

- **Settings → About → Privacy → Share anonymous usage data.** Off for the whole server, at once, from any of your devices. What was waiting to be sent is dropped.
- **`DO_NOT_TRACK=1`** in the server's environment keeps it off whatever the switch says.
- **`J3_TELEMETRY_ENABLED=false`** in the server's environment does the same.

A server run from a source checkout or on a CI runner sends nothing unless `J3_TELEMETRY_ENABLED=true`. Setting these variables for a server the installer set up is in [Operating: usage data](../operations/operating.md#usage-data).
