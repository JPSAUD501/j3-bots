# 0120: Conversations the operator is not in wait behind the scenes

**Status:** Accepted for 0.18. Amends [0038](0038-a-teammate-conversation-is-a-view-of-teammate-messages.md), whose "Between bots" rows leave the roster's list, and [0103](0103-a-room-of-bots-only-is-read-and-never-written-by-the-operator.md), whose rooms start behind the scenes.

## Context

The roster's list showed "Between bots", every pair of bots that wrote each other, after the operator's sections, and a bot that started a room of bots only had to choose to put it behind the scenes. With a few bots working together, those conversations filled the list the operator uses to reach the bots they talk to, and the operator reads them only to see how the work went.

## Decision

- **Every conversation the operator is not in lives behind the scenes by default.** The pairs of bots are listed there, after the bots and rooms moved there, under "Between bots", whatever list a bot is in; a deleted bot's pair stays in the other bot's details. The "Behind the scenes" row counts them with the bots and rooms. A search still finds them.
- **A room of bots only starts behind the scenes.** `start_room`'s `listed` is optional and defaults to `with_user`. A bot lists such a room when the operator asked to watch it, as its description says.
- **Existing rooms follow.** Migration 76 moves behind the scenes every room of bots only that is listed and whose place the operator never chose. One the operator showed or hid stays where they put it.
- **Nothing else changes.** What is behind the scenes still runs and notifies as before; a pair is still never unread.

## What it costs

- A room of bots only a bot listed because the operator asked to watch it moves behind the scenes with the rest: nothing recorded why it was listed. The operator brings it back from its menu, and their choice then stands.
- A 0.17 app keeps the pairs in its list until it updates.

## What was rejected

- **A computed rule on the server that hides every room of bots only.** It would override a bot's `listed` the operator asked for, and leave `Room.hidden` saying something the list does not do.
- **Hiding the pairs that involve a hidden bot only.** The pairs are never the operator's conversations, whatever list their bots are in.
