# 0140: A little one's history is readable, not a conversation

**Status:** Accepted for 0.21. Changes what [0070](0070-a-turns-plan-and-its-little-ones-are-its-work.md) and [0071](0071-a-bot-splits-into-little-ones-under-its-face-and-its-plan-is-a-quiet-card.md) said a little one shows, and builds on [0095](0095-little-ones-a-turn-handed-off-stay-until-they-are-home.md) for when one ends.

## Context

A little one showed a few words of what it does, its state and its progress, and nothing else. The owner wants to open one and see what it did: what it was asked, the steps it took and what it found. That is how the person checks the work a bot handed off, and why it took as long as it did.

The engine keeps all of it. Each subagent and each task the engine delegates runs in a child thread of the bot's session (`lineage.relationshipToParent: "subagent"`). The engine writes there the instructions as a user message, every item of the subagent's work, and its result as an assistant message. The `subagent` item of the parent's run names that thread (`childThreadId`). A task that runs in a linked environment (`remoteChild`) has no thread here. (**Read** at `bc0f04d`: `orchestrationV2.ts`, the `subagent` turn item, L2126-2140; `ClaudeAdapterV2.ts`, `emitSubagentConversationMessage`, L8157-8205, and its callers, L9002-9095.) The engine does not prune a thread's records, and J3 Bots archives a session's thread when it retires the session; it does not delete it (**Read** at `bc0f04d`).

## Decision

**A little one whose history can be read opens, read only, on a press: the task, what it did, and what it found. The server streams the history from the engine while the little one works, saves it as the little one ends, and serves the saved copy from then on.**

- **What a history is.** The first message of the child thread is the task. The steps are its items, said as a turn's steps are; the last 200 are kept, and the rest are counted. What it found is the last thing it said, which is its result once it has ended. Task and result keep at most 32 KB of text each, cut with an ellipsis. Its thinking is left out: it is no step, and a reader wants what the little one did, not how it reasoned. The little ones it handed work to (a Codex subagent's own) are listed. Each opens its own history, saved with its parent's, up to three levels deep.
- **Where it comes from.** engine-t3 names where the engine keeps each little one's history (an opaque source: the child thread). It reads that history whole, and follows it on the engine's own stream of the thread. The source never leaves the server.
- **Where it is kept.** The server keeps each little one in `little_ones`: as its turn's work shows it, its source, and once it has ended, its history. A little one goes with its turn, with the room its turn spoke to, and with the little one that handed it work. A little one a later turn takes up again moves to that turn.
- **When it is saved.** When the engine says a little one has ended, the server reads its history then and saves it. It tries again when the turn ends, and when the session ends with the little one still listed. That covers one that failed or was stopped, and one the engine never closed. A read that fails keeps no history. A history is never half-saved: it is read whole or not kept.
- **What `opens` means.** The turn's work marks a little one `opens` when it can be read now. While it works, that means the engine names a source. Once it has ended, it means its history was saved. A little one with no source, or one whose history could not be read as it ended, shows no `opens`, and a press does nothing.
- **What `work.littleOne` sends.** It sends the history as it stands, then again whenever it changes while the little one works. The stream ends once the little one has ended and its saved history was sent. A little one without `opens` is `NotFound`.
- **What a client shows.** A press on a little one with `opens` opens a sheet, on the web and the desktop app, or a screen, on Android. The sheet or screen shows, in order:
  - the little one's label and its state;
  - **The task**;
  - **What it did**, with the step rows a work fold uses;
  - **What it found**;
  - its own little ones, when it has any, each of which opens its own history.

  The sheet or screen has no composer: nobody writes to a little one. The words are the same on every client.
- **Protocol 11 holds.** `opens` is optional. An older client ignores it and never asks for a history, and a newer client reads none from an older server. `work.littleOne` is new. Only a client that saw `opens` calls it, which an older server never sends.

## Consequences

- The result a little one found is now on screen, beside the bot's own account of it. The bot still tells the result in its own words, to its audience; the history is there for the person who wants to check.
- A little one shows nothing new without a press: the family under the face keeps its look and its motion.
- Each save is one read of a thread the engine already keeps, so there is no new stream per subagent. A follow lasts only while someone has the history open.
- Saved histories grow with the turns that keep them, at most about 70 KB of text and 200 steps per little one. They go with their turn.
- A little one's steps show no images: the server names only the images of a turn's own steps.

## Alternatives considered

- **Read from the engine every time, never saving.** A retired session's thread is archived, and an engine reset loses it. A history that disappears with the engine would not be the record a person checks.
- **Make a little one a conversation the person can write to.** It would be a second voice, which [0070](0070-a-turns-plan-and-its-little-ones-are-its-work.md) declined, and the person asked to read what it did, not to talk to it.
- **Keep the thinking.** It is the longest part of most histories, and adds nothing to what was done and found.
- **Save at every change while it works.** It writes a large record many times for a history that the stream already shows live.
