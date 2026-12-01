# 0143: A bot uses a computer over the desktop app's link, with the bots the person picks there

**Status:** Accepted for 0.21. Follows [0130](0130-a-bot-uses-the-phone-over-its-link-with-what-the-person-turns-on-there.md), which gives a bot the phone the same way. Its switch that starts off, the bots the person picks and the folders for the file tools are superseded by [0148](0148-links-are-on-by-default-for-every-bot.md) in 0.22: the switch is on until the person turns it off, every bot may use the computer, and the file tools reach what commands do.

## Context

A bot works in a workspace on the person's server. Much of what the person asks of it is on another of their machines: a project on their laptop, a build that runs on their desktop, a file in their documents. The desktop app already runs on that machine, signed in to the server as a device of its own. There is no other way for a bot to reach that machine without a tool the person installs and secures themselves.

A command on a person's computer can do anything their account can do. The person should decide which computer a bot reaches, and which bots, and a command should ask first, as every change a bot makes does.

## Decision

**The desktop app, connected to a server of the person's, keeps a link of its own to it while the app runs, in the tray too, once the person turns on "Let bots use this computer" in Settings, This computer. Over it, the bots the person picks there run commands in the computer's own shell and read, write and list files within the folders they add. The primary bot is picked at first. A computer out of reach is answered as such at once, and the bot's turn goes on.**

### The tools

The bot tools (`computerTools.ts` in `packages/prompts`), each with an optional `computer`, by its name or its id, which a bot that may use two computers names:

| Tool | Does | Asks first |
|---|---|---|
| `computer_status` | Lists the computers the bot may use: whether each is in reach and since when, its system, its shell, its home folder and the folders the file tools work in | No |
| `computer_run` | Runs a command in the computer's shell, PowerShell on Windows (`-NoProfile`, its output in UTF-8) and the person's login shell on macOS and Linux, in a folder it names or the home folder, for at most `timeout` seconds (120 unless it says, at most 600). Answers with the exit code and the output, the first and last 32 KiB of it when it is longer than 64 KiB | Yes |
| `computer_read` | Reads a text file, at most 256 KiB | No |
| `computer_write` | Writes a text file, at most 256 KiB, making its folder | Yes |
| `computer_list` | Lists a folder, at most 500 entries | No |

Each description says plainly what the tool does and on which computer it runs. No rule in a prompt says what a bot may run.

### Who may use what

- **On the computer.** One switch, the folders, and the line the person reads before they turn it on: "Commands run as you, with everything your account can do. A bot you pick here can run anything you could, anywhere on this computer. The folders below limit only the bots’ file tools: a command can still read or change any file you can." The app keeps the switch and the folders, and holds the file tools to the folders itself, by their real paths, so a link in a folder that leads out of it does not count, and a link that leads nowhere, which a write could follow anywhere, is refused. A hard link cannot be told from the file it shares, so one in a folder to a file outside counts as within it.
- **On the server.** It keeps, for each computer, what the app last said of it (its system, shell, home and folders) and the bots that may use it (`computer_links`, `computer_bots`, migration 0089), set only by the app on that computer (`computer.grant`, `computer.setBots`). The first link adds the primary bot.
- **Off, or only away.** Only turning the switch off, or the app leaving that server for another or for the bots on this computer, says `bye` on the link, and the server forgets the computer and its bots; turned on again, it starts with the primary bot. The app says `bye` in place of the link's `hello`, so a server that had already forgotten the computer does not let the primary bot use it on the way. Quitting the app, the computer sleeping or losing its network only drops the link: the server keeps the bots, the computer is out of reach, and it is back as it was once the link is. Revoking the device forgets it too. A deleted bot leaves the list.
- **For a bot.** `ToolLists` lists the computer tools to a bot only while some computer, linked and not forgotten, lets it use them, and moves its list's version whenever that changes. `BotTools` checks again at each call.
- **Not on its own server.** In local mode the app's server runs on the same computer, as the person, and its bots already work there; the link does not run.

### The calls

- **On the link.** A WebSocket at `/api/computer/link`, authenticated as the phone's ([0128](0128-the-android-app-keeps-its-own-link-to-the-server-and-notifications-come-over-it.md)): the device's token as a bearer, checked before the upgrade, closed at once when the device is revoked. JSON frames: the app says `hello` with the protocol's version and its setup first, `setup` when the folders change, `ping` every 45 seconds, and `bye` when switched off; the server answers `pong`, sends `call` with an id and the request (`ComputerRequest`) and `cancel` with the id of a call to stop. The app answers `answer` with the same id, done with what the action returns (`COMPUTER_RESULTS`, which the server decodes) or failed and why (`ComputerFailure`: `off`, `outside`, `not-found`, `too-large`, `binary`, `failed`), and while a command runs, `output` with what it wrote since the last, at most 2,000 characters, about once a second. An answer to a call still waiting may be up to 2 MiB; any other frame keeps to 64 KiB, and a longer one ends the link. A link silent for 150 seconds is closed.
- **Out of reach.** With no link of the computer open, the call is answered at once: the computer has been out of reach since it was last heard from, and nothing was done.
- **No answer.** The server waits the command's timeout and 15 seconds more, or 30 seconds for a file. A link that drops first, or a computer that does not answer in time, is answered as maybe done, and the computer is told to stop it.
- **Every call is claimed.** Before it reaches the computer, the server matches it to its running turn, so it acts once and only for a running turn. Every 2 seconds while it waits, it checks the turn still runs; once it does not, it sends `cancel`. Stopping a command, on `cancel` or its timeout, ends its process tree as far as the system tells it: on Windows with `taskkill /T /F`, elsewhere by signalling its process group. A process that leaves the tree or the group on purpose, as a daemon does, may outlive it.
- **Approvals as for the phone.** `computer_run` and `computer_write` are not pre-approved: the harness asks as the bot's permission mode says. Reading and listing are pre-approved, as the bot's own reading tools are.
- **What the bot reads is data.** The computer's answer reaches the bot in a nonce-tagged `data-` block, as a phone's does. Others may have written what a file or a command's output says.

### What the person sees

Each call is a step of the bot's work: "Ran a command on Studio PC", "Read a file on Studio PC". Under it, the command or the path. While a command runs, the last line it wrote, on the step's progress line; once it ended, its output folds open under the step, with how it ended when that was not with success. The step keeps the end of the output, at most 8 KiB (`StepComputer`, kept in `computer_steps`, migration 0089).

## Costs

- **A command can do anything the person can.** The folders limit only the file tools, which the security line says. The person's control is which bots, which computer, and the approvals their bots' permission mode asks for.
- **What a command writes reaches the bot's model**, and so the AI provider its account is with, as anything else a bot reads does.
- **What a step shows is kept.** The conversation holds the command, the path and the end of the output for as long as it is kept.
- **The app must be running.** A computer whose app is closed is out of reach; the app keeps running in the tray while the link is on.
- **Tried on Linux only.** On Windows, the desktop app's tests run on GitHub's Windows runner check the shell, the output's encoding, a command of the longest length a bot may give and the end of its process tree, not a person's computer. On macOS, that they behave as written is **Assumed** from its documentation.

## Rejected

**A remote shell the person sets up, as SSH.** It needs an open port or a tunnel and keys the person manages, and gives a bot no way to be told the computer is away.

**Commands held to the folders too.** A shell cannot be held to a folder without a sandbox of each system's own, and a command that may not leave one is of little use for a build or a script. Saying so plainly is more honest than a limit that looks safer than it is.

**Asking on the computer at each call.** The person is often talking to the bot elsewhere, and a routine could never use it. A command still asks, where the bot's permission mode says to.

**The browser host's link.** The desktop app already links to the server as the bots' browser ([0110](0110-j3-bots-runs-its-own-browsers-and-the-engines-is-off.md)). A link of its own keeps each one's frames, limits and lifetime apart, and either can be off while the other is on.
