# 0130: A bot uses the phone over its link, with what the person turns on there

**Status:** Accepted for 0.19. Builds on [0128](0128-the-android-app-keeps-its-own-link-to-the-server-and-notifications-come-over-it.md). Its switch for each ability and the bots the person chooses for it are superseded by [0148](0148-links-are-on-by-default-for-every-bot.md) in 0.22: every bot may use each phone whose link is on, for whatever Android lets the app use there, which the Phone page asks for with Allow.

## Context

The Android app keeps a link of its own to its server ([0128](0128-the-android-app-keeps-its-own-link-to-the-server-and-notifications-come-over-it.md)), open while the app is closed. A bot working for the person often needs what only the phone has: their calendar, their contacts, a photo they took, where they are, or a way to hand them a text to paste. There is no other way for a bot to reach these, and the link is already the phone's own channel to its own server, with no third party in between.

What a phone holds is the person's most private data. A bot should reach only what the person turned on, on that phone, for the bots they chose, and a change on the phone should ask first, as every change a bot makes does.

## Decision

**A bot uses five abilities of an Android phone over its link: its calendar, its contacts, its photos, its location, and its clipboard, which a bot only writes to. Each works only once the person turns it on, on the phone, in Settings, Phone, for the bots they choose, with the primary bot chosen at first. A phone out of reach is answered as such at once, and the bot's turn goes on.**

### The abilities

`PhoneAbility` in `packages/contracts`, and the bot tools that use each (`phoneTools.ts` in `packages/prompts`):

| Ability | Reads | Changes, which ask first |
|---|---|---|
| `calendar` | `phone_calendar_events`: the events of every calendar the phone shows that overlap a stretch of time, read through Android's instances, so each occurrence of a repeating one comes apart, with its own id, start and end, and says it repeats | `phone_calendar_change`: create, update (the event whole) or delete one event; for one that repeats, its `scope`, which it must say: `this` occurrence alone, written as an exception of its series (a cancelled one for a deletion), or the whole `series`, which keeps its start, its duration and how it repeats unless the change moves its times |
| `contacts` | `phone_contacts_find`: by name, number, email address or company | `phone_contacts_change`: create one on the phone, or change one. A change goes to the contact's own entry, kept on the phone or in an account the phone writes back to, never one an app syncs and only reads, as a messaging app's; a contact with none gets a new entry on the phone, joined to it. So what another app syncs to it stays |
| `photos` | `phone_photos_find`, by when a photo was taken and by album, newest first; `phone_photo`, one photo as an image at most 1,024 pixels on its longer side | `phone_photo_save`: an image from the bot's workspace (JPEG, PNG or WebP, checked by its bytes on the server and again by Android, at most 1.5 MB, 16,384 pixels on a side and 50 million in all) saved to the album J3 Bots, from Android 10, where the app's own files need no permission |
| `location` | `phone_location`: a new fix within 12 seconds, or else the last one the phone knows, with when it was | none |
| `clipboard` | none: from Android 10, only the app in front, or the keyboard, may read it, and the app is closed when a bot asks | `phone_clipboard_set`: copy a text for the person to paste |

### Who may use what

- **On the phone.** The Phone page lists the five, each with a switch. Turning one on asks Android for what it needs, in Android's own dialogs; location asks to be allowed all the time, since the app is usually closed when a bot asks. Once on, the page lists the bots, the primary one chosen, and the person picks the others.
- **On the server.** It keeps, for each phone, the abilities on and the bots that may use each (`phone_abilities`, `phone_ability_bots`, migration 0081), set only by the phone itself (`phone.abilities`, `phone.setAbility`). They last while the phone's link is on: turning the link off, or revoking the device, takes them all. A deleted bot leaves the list.
- **For a bot.** `ToolLists` lists a phone tool to a bot only while some phone lets it use that ability, and moves its list's version whenever that changes, so the tools come and go without a new session. `BotTools` checks again at each call. A bot that may use an ability on two phones names one with `phone`, by its id when they share a name.
- **On the phone, again.** The phone keeps the abilities on for itself too, and answers a call for any other with `off`; Android answers for what it no longer allows, which the bot reads as `permission`.

### The calls

- **On the link.** The server sends `call`, with an id and the request (`PhoneRequest`, one action of one ability); the phone answers `answer` with the same id: done, with what the action returns (`PHONE_RESULTS`, which the server decodes), or failed and why (`PhoneFailure`: `off`, `permission`, `not-found`, `unavailable`, `failed`). An answer to a call still waiting may be up to 2 MiB for a photo and 256 KiB for anything else, which the phone keeps to by cutting long texts and answering `failed` past it; every other frame from the phone, and an answer to no call waiting, keeps the limit of 1,024 characters, and a longer one ends the link. A `call` that saves an image carries it whole, in base64, which its 1.5 MB keeps under the same 2 MiB; a larger image is refused, and the bot makes it smaller first. One frame is simpler than a transfer in parts, and an image a person keeps rarely needs more.
- **Out of reach.** With no link of the phone open, the call is answered at once: the phone has been out of reach since it was last heard from, and nothing was done. Nothing waits for the phone, and nothing is kept to do later.
- **No answer.** The server waits 20 seconds. A link that drops first, or a phone that does not answer in time, is answered as maybe done: the bot looks before it tries again.
- **Changes ask first.** The tools that change something on the phone are not pre-approved: the harness asks as the bot's permission mode says, and the server claims the call for its turn before it sends it, so it acts once and only for a running turn. Reading is pre-approved, as the bot's own reading tools are.
- **Every call is claimed.** Before it reaches the phone, the server matches it to its running turn, so it acts once and only while a turn runs.
- **What the bot reads is data.** The phone's answer reaches the bot in a nonce-tagged `data-` block, as a connector's does: others wrote much of what a phone holds, as an invitation's notes. No rule in a prompt says what the bot may do with it; the bot decides, within what the server lets each tool reach.
- **On the phone**, a call runs on threads of the service's own, with the phone held awake until it is answered.

### What the person sees

Each call is a step of the bot's work, in plain words: "Found 2 contacts", "Added an event to the calendar", "Copied a text to the phone". A client loads these words apart, once a work fold opens on a phone step, and shows such a step as "Used the phone" until they come, so a window's first load carries none. Under it, what it was about and on which phone, from the phone's own answer rather than what the bot said: the titles of the events read, the names of the contacts found, the event or contact as the phone has it after a change, a deleted event as it was, the photo's file name, and the text copied (`StepPhone`, kept in `phone_steps`, migration 0081). A location step says none of where the phone is.

### Later

Saving other files to the phone, or larger ones, opening an app on it, and what a phone tells the server on its own (a notification it showed, a message it got) are each a decision of their own; the link's tagged frames leave room for them.

## Costs

- **What a step shows is kept.** The conversation holds, on each step, the titles, names and text it shows, for as long as the conversation is kept.
- **The person's data reaches the bot's model.** What a bot reads on the phone goes into its context, and so to the AI provider its account is with. The switches and the choice of bots are the person's control over that; nothing reaches a bot they did not choose.
- **Location all the time.** Android asks for it plainly, and the person may refuse; the ability is then off. While on, a bot may know where the phone is whenever it asks.
- **Behavior on a real phone is not tried yet.** That Android lets the service read location, contacts, the calendar and the gallery, and write the clipboard, while the app is closed, with these permissions, is **Assumed** from Android's documentation, not tried on a device. So is how long a fix takes.
- **Nothing on iOS**, where the app keeps no link.

## Rejected

**Every bot, once on.** Simpler, but a bot the person made for one job would reach their contacts and location too.

**Asking on the phone at each call.** The person would have to answer on the phone while talking to a bot elsewhere, and a routine could never use it. A change still asks, where the bot's permission mode says to.

**Waiting for a phone out of reach.** The turn would hang for as long as the phone is away, with nothing to tell the person meanwhile.
