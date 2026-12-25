# Glossary

These words have one meaning each in J3 Bots' code, prompts, interface and docs. The list holds the
ones that are easy to confuse. A word that means what it says is not here.

## People and bots

| Term        | Meaning                                                                                         |
| ----------- | ----------------------------------------------------------------------------------------------- |
| Operator    | The one person who runs J3 Bots and owns its bots. Prompts and the interface say "the user" or "you". |
| Bot         | A persistent teammate with a name, a job, a conversation and a memory. Never "agent" or "assistant". |
| Teammate    | From one bot's point of view, any other bot of the same operator.                               |
| Primary bot | The operator's default contact, at most one. Only it may make bots, or change another's job or AI. |
| Little one  | A copy of itself a bot splits into for part of a turn. It has no name and never speaks: the bot tells what it found. |

## Where things are said

| Term                  | Meaning                                                                               |
| --------------------- | ------------------------------------------------------------------------------------- |
| Conversation          | The ongoing exchange between the operator and one bot. J3 Bots stores it, and it outlives every session. |
| Telegram conversation | A second conversation with the same bot, held in Telegram. The apps show it and send no message there. |
| Room                  | A group chat of two to six bots, all equal, with or without the operator.             |
| Teammate conversation | The record of what two bots sent each other. It is a view: nobody writes in it.       |
| Entry                 | One item of a conversation or a room: a message, a card or a notice.                  |
| Card                  | An entry with a structure of its own, such as a question or an approval.              |
| Audience              | Where a turn's speech goes: the bot's conversation, one room, or its Telegram conversation. |
| Behind the scenes     | Where conversations wait that the operator is not in, out of the roster's list.       |

## How bots run

| Term         | Meaning                                                                                        |
| ------------ | ---------------------------------------------------------------------------------------------- |
| Engine       | The T3 Code server that J3 Bots runs and drives, unmodified. Never "backend".                  |
| Harness      | The program that runs a model for the engine: Claude Code or Codex.                            |
| AI account   | One sign-in to a harness. In code, a provider.                                                 |
| Session      | An engine thread that gives a bot working context. It is replaceable, and the operator never sees one. |
| Main session | The one session that takes a bot's conversation, rooms and Telegram.                           |
| Side session | A fresh session for one attempt of a routine's run.                                            |
| Rotation     | Replacing a bot's main session with a new one that starts from a digest of the conversation.   |
| Wake         | A reason for a bot to take a turn, stored before anything acts on it. Its kind is `user`, `room`, `bot`, `routine` or `system`. |
| Envelope     | The text the engine is sent for one or more wakes: who speaks, where, and what the bot missed. |
| Dispatch     | One send of an envelope to one session, stored before the engine is called.                    |
| Turn         | The work a bot does on a dispatch. It may say nothing, one thing or several.                   |
| Steer        | A dispatch into a turn that is already running, instead of a new turn.                         |
| Stop         | The operator's order to end work. It is stored, and lasts until the engine shows the work ended. |
| Screen run   | One time a bot is on the operator's own screen. The interface calls it Helping Hand.           |

## What bots keep

| Term      | Meaning                                                                                           |
| --------- | ------------------------------------------------------------------------------------------------- |
| Home      | The folder that holds everything of one J3 Bots server, `~/.j3-bots` unless `J3_HOME` says otherwise. |
| Workspace | One bot's folder in the home: its memory, its skills and the files it makes.                      |
| Memory    | Markdown files: a short pinned note the bot has in every turn, and a log it searches.             |
| Skill     | A folder with a `SKILL.md` that says how to do something and when it applies.                     |
| Routine   | A saved instruction and what starts it: a time, a webhook, a connector's event or a page that changes. |
| Connector | An MCP server the bots use through J3 Bots, which keeps its sign-in.                              |
| App       | A page a bot made for the operator to keep. It outlives the bot. Call J3 Bots' own apps "clients". |

How these fit together is in [Architecture](01_architecture.md).
