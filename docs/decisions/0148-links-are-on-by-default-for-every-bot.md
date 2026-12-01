# 0148: Links are on by default, for every bot

**Status:** Accepted for 0.22. Supersedes, in [0143](0143-a-bot-uses-a-computer-over-the-desktop-apps-link-with-the-bots-the-person-picks-there.md), the switch that starts off, the bots the person picks, and the folders that limit the file tools.

## Context

In 0.21, a bot used a computer only after the person turned "Let bots use this computer" on, on that computer, picked the bots that could, and added folders for the file tools ([0143](0143-a-bot-uses-a-computer-over-the-desktop-apps-link-with-the-bots-the-person-picks-there.md)). Each was a choice the person had to find and make before a bot could help, and two of them guarded less than they seemed to:

- **The folders** limited only the file tools. A command could already read or change any file the person can, as the line beside the switch said.
- **The bots picked** kept a computer from a bot the person made for another job. But every bot is the person's own, and works on their server under the permission mode they set for it, which can ask before it runs a command or writes a file.

The person running J3 Bots wants their bots to help on their computers without setting each one up first.

## Decision

**The desktop app, connected to a server of the person's, lets every bot use the computer it runs on, from the start: "Let bots use this computer" in Settings, This computer, is on until the person turns it off. The file tools reach what the commands do: any path, by its absolute path, as the person.**

- **On the computer.** Settings, This computer, shows the switch, with one line beside it: "Every bot runs commands and uses files here as you, with everything your account can do, anywhere on this computer." While it is on, it also shows whether the link is up. The app keeps whether the person turned it off (`computerLink.off`), on whichever server it is connected to. An install of 0.21 keeps its switch off only where it was off with folders added, which only someone who had turned it on did, before turning it off or leaving that server. Every other install, the ones that never touched it among them, has it on. 0.21 did not keep "never turned on" apart from "turned off", so this is the nearest the app can tell.
- **On the server.** Every bot may use each computer whose link is on (`computer_links`), from its first `hello` until its `bye` or the device's revocation. Migration 0091 drops `computer_bots`, and `computer.grant` and `computer.setBots` go. `ToolLists` lists the computer tools to every bot while some computer is linked, and moves every bot's list's version when one comes or goes.
- **The file tools.** `computer_read`, `computer_write` and `computer_list` take an absolute path and work as the person, links followed, as a command would. The answer `outside` goes, and so does the `setup` frame, which said the folders as they changed.
- **Off, or only away.** As in 0143: turning the switch off says `bye`, and so does the app leaving that server, for another or for the bots on this computer. Quitting, sleep or a dropped network only take the computer out of reach. The app stays in the tray when its window closes while the link is on, so with it on by default, closing the window no longer quits the app on a computer connected to a server.

Everything else in 0143 holds: the tools and their approvals, the link and its frames, out of reach answered at once, every call claimed for its turn, and what the person sees.

## Costs

- **Every bot can run commands on the computer from the start.** Nobody chooses it first. What stands between a bot and the person's computer is the permission mode the person set for that bot, which asks before `computer_run` and `computer_write` unless they let it act without asking, and the switch they can turn off.
- **The file tools reach everything the person's account reaches**, without a folder to hold them, as commands already did.
- **The app keeps running in the tray** on a computer connected to a server, until the person quits it or turns the switch off.
- **An app and a server of different versions.** A 0.21 app on a 0.22 server keeps its link, and every bot uses the computer, but its list of bots fails to load. A 0.22 app on a 0.21 server does not link: that server wants the folders in the `hello`. The apps and the server update together, and the update notes say so.

## Rejected

**On by default, still with bots and folders to pick.** The choices would stay for the few who want them, and the screen would stay long for everyone else.

**Keeping the folders for the file tools only.** They looked like a limit and were not one: a bot can run `cat` where it may not use `computer_read`.

**Asking the person at the first launch of 0.22.** It is the choice made for them that this decision removes.
