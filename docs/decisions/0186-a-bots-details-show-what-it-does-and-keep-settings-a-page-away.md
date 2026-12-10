# 0186: A bot's details show what it does, and keep its settings a page away

**Status:** Accepted for 0.28.

## Context

A bot's details answered "what is this bot, and what runs without me" in one long scroll: the profile with the whole job, then routines, apps, teammates, Telegram, files as large cards, memory, connectors, model and permission mode, the browser, the working context and Delete. A section with nothing in it still said so in a sentence ("Files Lia sends you appear here", "hasn't saved anything to memory yet"). In a bot that has worked for months the lists grew without end, and the job, often a long set of instructions, filled the first screen. A person opening the details to see what a bot does found the technical settings mixed in with it.

## Decision

**The first page of a bot's details shows who it is and what it does; everything else is on a Settings page inside the details, one press away.**

- **Profile.** The avatar, the name, the title and the job, clamped to two lines with **See all**, which shows the rest in place, and **Show less**. Edit and Share… stay on it. Stop stays under it while the bot has work running, and the behind-the-scenes line after that.
- **Only what has content.** Routines, the apps it made, its teammates and its files show when they hold something. A list with nothing in it is not shown at all, with no sentence in its place.
- **Three rows each.** A list shows its first three: routines that run on their own first, soonest next run first, then paused ones; apps with archived ones last; teammates and files newest first. When it holds more, **See all N** beside its title opens the whole list on a page of the details, with Back. Files are compact rows (kind, name, when), not cards.
- **Settings last.** After a hairline, one row, **Settings**, opens a page of the details with Back: its AI (model and permission mode, each opening the bot's form at its model), what it can use (the browser switch, its connectors, Telegram), its memory, and, apart at the end, Start fresh and Delete.
- **What leads in lands on the right page.** The bot's card's Routines opens the routines page, which, with none yet, says what a routine is. A notice that tells the operator to change a setting (a model that keeps the working context from opening, a permission mode the machine refuses, an AI that asks before acting in Auto) says "in its settings" and has **Open settings**, which opens the details at that page; in a room, a member's refused mode opens that member's. On the web the page is in the address (`?details=settings`), so Back goes through it and quick access can hand it to the main window; on Android each page is a screen of the native stack.
- **Rooms alike where the same idea applies.** A room's members show three, with See all; with none, no section. Nothing else of a room's details changes.

## Costs

- **Two presses to the settings** that were one scroll away: the model, the permission mode, the browser switch, memory, Start fresh and Delete. Every message that sends the operator to one of them opens that page directly.
- **See all hides rows** that were in view. Three is enough for what a person checks at a glance; the rest is one press away.

## Rejected

- **Collapsible sections on one page.** They keep the length, add a control per section, and a collapsed section still takes a line when it is empty.
- **Settings in a separate dialog or in Settings of the app.** They belong to one bot; a page of its details keeps them with the bot, and Close still closes the whole panel.
- **An empty state per list.** The routines page keeps one, because the bot's card leads there when there are none.
