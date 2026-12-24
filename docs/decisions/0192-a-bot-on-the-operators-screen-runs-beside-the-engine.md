# 0192: A bot on the operator's screen runs beside the engine, and the desktop app does what it says

**Status:** Accepted for 0.30. How the app uses the mouse and the keyboard on each system is [0193](0193-the-desktop-app-has-hands-of-its-own.md), and how it hears the person [0195](0195-a-bot-on-the-screen-hears-the-person-as-they-speak.md).

## Context

The owner asked for a bot that works beside the person on their own screen: the operator presses a key anywhere on their computer, says or types what they want, and the bot sees the screen, uses the mouse and the keyboard while they watch, and answers on the screen itself. It had to run on the plan the operator already pays for, with no API key.

It is only useful when it is quick, and three things decide that:

- **The answer is text that is acted on as it is written.** Commands come as lines, and each runs once its line ends. A tool call would arrive only once it is whole.
- **One answer holds several steps.** The model looks again after what changes the screen, not after every click. A look costs about 3 s, so what needs none goes in the same answer: keys and text whose place is sure, with a short `wait` between them, the step an `ask` is about, which runs on a yes, and a `done` with no words. That one holds when every command ran and the screen is another one since, with no more asked of the model. It does not where the person was asked something, not where the person's own pointer moved meanwhile, and not where the app's own bar, frames and arrow are in the pictures (Linux and macOS), as each of these alone changes them: then the model looks, as it does before it says anything of a result.
- **What came of the last steps travels with the next picture**, so looking costs no turn of its own.

A bot's session in the engine gives none of the three. The engine holds streamed text back to the end of a paragraph or a list item (**Read**), each call to a tool is a turn of the model, and a bot's instructions and tools are long. Codex's live voice cannot be the bot: it takes no pictures and gives no answer in text alone. It is its ears ([0195](0195-a-bot-on-the-screen-hears-the-person-as-they-speak.md)).

## Decision

**A bot on the operator's screen is a screen run: a conversation with a model of its own, which the server holds beside the engine, on an AI account the operator is signed in to. The desktop app sends pictures and requests over a link of its own, and does, draws, guards and stops everything by itself.**

- **What each side does.** The server holds the model, reads its text into numbered commands as it comes, and keeps the record. The app takes the pictures, does the commands in order, draws, and decides when one is not done. A stop, or the operator's own press or key, never waits for the network.
- **The link.** `GET /api/screen/link`, with the device's token, while a bot is on the screen. It has a version of its own (`SCREEN_LINK_PROTOCOL_VERSION`), and protocol 11 is unchanged: a server says it has it with `screenRuns: true` in the roster snapshot. Pictures go only over HTTPS, or to a server on the same computer.
- **The models.** `packages/screen-models` runs the operator's own Claude Code and Codex, with the account's connection and with no tool, file, shell, resume or instruction of anyone else's. Codex runs `gpt-6.1-terra`, or `gpt-6.3-astra` where that is not offered. Claude Code runs the newest Sonnet, or the newest Opus where there is none, and never a Haiku, which missed small targets.
- **The account** is the operator's choice in Settings → Providers, or the server's: one with allowance left, then the bot's own. One that reaches its limit or is signed out hands over to the next in the middle of a request.
- **Conversations stay short.** Every picture stays in a conversation, and a model slows down as they pile up: its first word came after 1.3 s at 6,000 tokens, after 2.2 s at 19,000, and after 0.9 s in a new conversation. At four pictures the server opens another, and by the sixth it takes over with what was asked and done, in words.
- **An account's Codex conversations share one process**, its ears among them, since each process takes seconds to start on a small computer. It is started before the person asks for a bot, and stays an hour after the last one left, so it takes memory on the server meanwhile. Claude Code takes what leads a conversation as it starts, so each has a process of its own.
- **The operator comes first.** Their own input interrupts the bot, which waits until they stop and looks again. `ask` waits for their yes with no countdown. Stop, `Esc` twice where the system lets the app hear it, a Stop from any other client, a locked or sleeping computer and a lost link all end what runs.
- **What it may not do.** It does nothing on J3 Bots' own windows, where a click would be the bot approving itself; it types nothing into a password field where the system tells of one; and it gets no picture while a private window of J3 Browser is in sight.
- **Only a person starts one**, at the computer it happens on: from the app, by the shortcut (`Ctrl+Shift+Y`, `⌘⇧Y`), or by pressing a bot's offer (`offer: { use_screen: goal, brief }`), which starts at the goal at once. The bot has only the last of its conversation there, so `brief` is what it notes for itself with the offer. The goal and the brief are the bot's own words, and it is told so, then and whenever it reads of the request later: what it asks before, it asks before here too. No bot, routine or other device can start one.
- **The bot can leave by itself**, with `leave` in place of `done`, when the person says that was all or tells it to go. Its goodbye stays long enough to be read, and it waits for whoever is still speaking. Whatever they ask for meanwhile keeps it there; a thank you does not.
- **What stays** is told as a call is: one entry of the bot's conversation for each time it was on the screen, "Helping Hand · 4 min" (`screen-run`), whatever was asked meanwhile, and none for a time it did nothing in. What was asked, what the bot said it did, said and asked, and how it ended are a row per request of a table of their own (`screen_requests`, migration 0109). Only the bot reads them, with `read_screen_runs`, and its main session is told of them in short with its next turn. Never a picture, a sound, a click or what it typed.
- **It is at the next step while the model still writes this one.** The words of a `say` and the frame of a `box` show as they are written. The bot's pointer sets off to a click as soon as its place is written, before the name of what is there. A text is typed as it comes, whole words at a time. The place is checked while the pointer is on its way, and nothing is pressed before that.
- **How it answers.** On the screen, at the thing itself: a closed frame around it in the bot's color, and a note whose beak touches the frame, so the words and what they are about read as one. The operator looks at the page, not at the top of the screen. The bar is the bot itself, whose eye and words say what it is doing, and a balloon only for words with no place on the screen. It never speaks aloud.
- **Asking stands there too.** A question, or a step the operator does themselves, is about the frame drawn right before it: the bar's own window leaves the top and stands beside it with the buttons, as the window with the marks lets every click through. A step ends when the operator says it is done, not at their first click, which may be one of several.

## Costs

- **It sees in pictures, not in video.** Each look is one picture and one answer. Measured with the owner's account on 2026-12-21, through a proxy and on made-up screens (medians of three runs of a five-step task): 1.1 s to the first command and 5.1 s in all with Claude Sonnet 5.6.
- **It uses the operator's plan**, a picture per look, and up to 80 looks for one request. Codex runs on its `priority` tier, which answers sooner and takes more of the plan.
- **It is full access.** A bot with the mouse can do whatever the operator can. The first time, the bar says so and waits for their yes. What the bot is told about asking first is a prompt, not a lock. The account the pictures go to is named there too. Only the server knows it, so the app opens a link before the yes, says that it has none yet (`agreed: false`), and is told the name: no picture is taken, and the model is told nothing. The harness is only started, so that the bot is there sooner after the yes. The app opens such a link later too, ahead of a run.
- **Two harnesses are run in a way of J3 Bots' own**, beside the engine's. A new version of either may change what a flag or a setting does. Tests run the drivers against a stand-in, and what a request carries was checked against an endpoint that kept it (**Verified** on Claude Code 2.1.337 and Codex 0.178.0).
- **Two things the operator set still reach the model, or do not.** An `AGENTS.md` they put in a Codex home is read, as Codex has no switch for it. Their Claude `--settings` argument is replaced by the driver's own, and launch arguments that would add tools or another protocol are left out.
- **On Claude Code, what it is told is on disk while it is open.** It takes its instructions from a file, so the bot's job, its pinned memory and the latest of its conversation are in a private folder of the server's home until the conversation ends. Codex is told over its pipe.
- **Accounts of other harnesses cannot run it**, as an ACP agent has no way to run without its tools.

## Rejected

- **An entry per request, with what was asked and done.** It was so at first. The owner saw one sitting with the bot become a column of messages nobody had written. It had been one thing, like a call, and they had watched it.
- **The engine's sessions, with screen tools.** One step per turn, text held back, and long instructions: several times slower.
- **A realtime model with an API key.** The quickest that is offered to others, and the owner ruled keys out: people already pay for a plan.
- **A local speech model.** [0107](0107-dictation-goes-to-the-operators-cloud-provider-and-the-server-runs-no-speech-model.md) dropped one for how it heard Portuguese and how much it downloaded.
- **The model in the desktop app.** The sign-ins, the bot's memory and the conversation are the server's, and the app would need a copy of each.
- **The computer link** ([0143](0143-a-bot-uses-a-computer-over-the-desktop-apps-link-with-the-bots-the-person-picks-there.md)) for this too. A bot uses that one by itself, with nobody there. This one exists only while a person watches.
- **Video of the screen.** No model on these plans takes it.
