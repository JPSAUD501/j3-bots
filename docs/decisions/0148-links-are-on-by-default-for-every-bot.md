# 0148: Links are on by default, for every bot

**Status:** Accepted for 0.22. Supersedes, in [0143](0143-a-bot-uses-a-computer-over-the-desktop-apps-link-with-the-bots-the-person-picks-there.md), the switch that starts off, the bots the person picks, and the folders that limit the file tools; and, in [0130](0130-a-bot-uses-the-phone-over-its-link-with-what-the-person-turns-on-there.md), the switch for each ability of the phone and the bots the person chooses for it.

## Context

Before 0.22, a bot used one of the person's machines only once the person had chosen it there, bot by bot:

- **A computer** ([0143](0143-a-bot-uses-a-computer-over-the-desktop-apps-link-with-the-bots-the-person-picks-there.md), 0.21): only after the person turned "Let bots use this computer" on, on that computer, picked the bots that could, and added folders for the file tools.
- **A phone** ([0130](0130-a-bot-uses-the-phone-over-its-link-with-what-the-person-turns-on-there.md), 0.19): its calendar, contacts, photos, location or clipboard only after the person turned that ability on, on the phone, in Settings, Phone, and chose the bots that could use it, the primary bot at first.

Each was a choice the person had to find and make before a bot could help, and several guarded less than they seemed to:

- **The computer's folders** limited only the file tools. A command could already read or change any file the person can, as the line beside the switch said.
- **The phone's switches** asked Android for its permission as they turned on, and the phone kept the abilities on apart from Android's own. But Android's permission already decides what the app may read or change, and a call it does not allow fails there whatever the switch said: two settings for one thing, which could disagree.
- **The bots picked**, on either, kept the machine from a bot the person made for another job. But every bot is the person's own, and works on their server under the permission mode they set for it, which can ask before it runs a command, writes a file or changes anything on the phone.

The person running J3 Bots wants their bots to help on their computers and their phone without setting each one up first.

## Decision

**Every bot may use each of the person's machines whose link is on. The desktop app connected to a server of the person's links the computer it runs on from the start: "Let bots use this computer" in Settings, This computer, is on until the person turns it off, and the file tools reach what the commands do. An Android phone whose link is on is every bot's for whatever Android lets the app use there: Settings, Phone, shows its five abilities, each with Allow, which asks Android in its own dialogs, or Allowed once Android does.**

### The computer

- **On the computer.** Settings, This computer, shows the switch, with one line beside it: "Every bot runs commands and uses files here as you, with everything your account can do, anywhere on this computer." While it is on, it also shows whether the link is up. The app keeps whether the person turned it off (`computerLink.off`), on whichever server it is connected to. An install of 0.21 keeps its switch off only where it was off with folders added, which only someone who had turned it on did, before turning it off or leaving that server. Every other install, the ones that never touched it among them, has it on. 0.21 did not keep "never turned on" apart from "turned off", so this is the nearest the app can tell.
- **On the server.** Every bot may use each computer whose link is on (`computer_links`), from its first `hello` until its `bye` or the device's revocation. Migration 0091 drops `computer_bots`, and `computer.grant` and `computer.setBots` go.
- **The file tools.** `computer_read`, `computer_write` and `computer_list` take an absolute path and work as the person, links followed, as a command would. The answer `outside` goes, and so does the `setup` frame, which said the folders as they changed.
- **Off, or only away.** As in 0143: turning the switch off says `bye`, and so does the app leaving that server, for another or for the bots on this computer. Quitting, sleep or a dropped network only take the computer out of reach. The app stays in the tray when its window closes while the link is on, so with it on by default, closing the window no longer quits the app on a computer connected to a server.

### The phone

- **On the phone.** The Phone page lists calendar, contacts, photos, location and clipboard, each with what a bot does with it, and Allow or Allowed. Allow asks Android as turning a switch on did (location while in use, then all the time); refused for good, it opens the app's page in Android's settings. The clipboard needs no permission, so it is always allowed. Under them, Android settings opens the app's page there, where the person takes back what they allowed; the page reads it all again as the app comes back. The service keeps no list of abilities of its own: a call for one Android does not allow is answered `permission`, and the answer `off` goes.
- **On the server.** Every bot may use each phone with a `phone_links` row, from its first `hello` until its `bye` or the device's revocation. Migration 0092 drops `phone_abilities` and `phone_ability_bots`, and `phone.abilities`, `phone.setAbility` and `Conflict("phone-link-off")` go.
- **The link itself** stays as [0128](0128-the-android-app-keeps-its-own-link-to-the-server-and-notifications-come-over-it.md) says: "Stay connected" is off until the person turns it on, since it asks Android for notifications and keeps a service running.

### The tools

`ToolLists` lists the computer tools to every bot while some computer is linked, and the phone tools while some phone is, and moves every bot's list's version when one comes or goes.

Everything else in 0143 and 0130 holds: the tools and their approvals, the links and their frames, out of reach answered at once, every call claimed for its turn, and what the person sees.

## Costs

- **Every bot can run commands on the computer from the start.** Nobody chooses it first. What stands between a bot and the person's computer is the permission mode the person set for that bot, which asks before `computer_run` and `computer_write` unless they let it act without asking, and the switch they can turn off.
- **The file tools reach everything the person's account reaches**, without a folder to hold them, as commands already did.
- **The app keeps running in the tray** on a computer connected to a server, until the person quits it or turns the switch off.
- **Every bot reaches what Android allows on the phone.** Nobody chooses the bots. What stands between a bot and the person's phone is Android's permission, the permission mode the person set for that bot, which asks before a change unless they let it act without asking, and "Stay connected".
- **What a phone allowed before 0.22 is every bot's now.** An ability the person turned on for one bot was allowed in Android, and stays allowed.
- **A bot may call a phone tool Android does not allow.** It is listed while the link is on, and the phone answers `permission`, which tells the bot the person allows it on the phone.
- **An app and a server of different versions.**
  - A 0.21 desktop app on a 0.22 server keeps its link, and every bot uses the computer, but its list of bots fails to load. A 0.22 desktop app on a 0.21 server does not link: that server wants the folders in the `hello`.
  - A 0.21 Android app on a 0.22 server keeps its link, but its page cannot read what bots may use, and its service answers a call for an ability it did not keep as `off`, which the newer server does not read: the bot hears the phone may not have answered. A 0.22 Android app on a 0.21 server chooses no bots there, so its bots get no phone tools.
  - The apps and the server update together, and the update notes say so.

## Rejected

**On by default, still with bots and folders to pick.** The choices would stay for the few who want them, and the screens would stay long for everyone else.

**Keeping the folders for the file tools only.** They looked like a limit and were not one: a bot can run `cat` where it may not use `computer_read`.

**A switch for each ability of the phone, on by default.** It would say again what Android's permission says, and could disagree with it.

**Asking the person at the first launch of 0.22.** It is the choice made for them that this decision removes.
