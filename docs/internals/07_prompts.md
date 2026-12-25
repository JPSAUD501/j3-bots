# Prompts

The text that shapes a bot is in `packages/prompts`. A change there is a change in how every bot
behaves, and is reviewed as one.

The words are original. Never paste in another product's prompt, or a capture of one
([Original text](../../CONTRIBUTING.md#original-text)).

## What goes where

| Text | Holds | Reaches the model |
| --- | --- | --- |
| [Base prompt](../../packages/prompts/src/templates/base.md) | How every bot behaves | In every turn of every bot |
| Profile and pinned memory | Who this bot is, and what it must always know | In every turn of that bot |
| [Wake envelope](../../packages/prompts/src/envelope.ts) | Why the bot is awake, and what it missed | Once, as the turn's message |
| [Tool descriptions](../../packages/prompts/src/tools.ts) | When to use a tool and what comes back | With the tool list |
| [Shipped skills](../../packages/prompts/src/skills) | Procedures too long for the base prompt | When a task calls for one |

- **A profile says what a bot is for, never how to behave.** Tone and safety have to be the same for
  every bot.
- **What changes from turn to turn goes in the envelope.** In the instructions it would be out of
  date and would break prompt caching.
- **A rule for one situation goes in that situation's envelope or tool,** not in the base prompt.
  Every bot pays for every word there on every turn. A test holds it to a word budget; cut something
  before raising that.
- **What only some bots have is told only to them.** The rules for the browser and for connectors
  are added beside the profile of a bot that has them.

On Codex, one process serves every bot of an account, so the base prompt is one text for all of
them. The operator's name is therefore the only thing filled into it. Anything about one bot belongs
in its own part, which Codex reads from `AGENTS.md` in the workspace. Claude Code reads both parts
from one file, `.j3/system.md`. Either way a change arrives when the bot's session is next started or
resumed, so what a bot must know now goes in its next envelope.

## Product decisions in the base prompt

Most of its wording can be improved freely. These parts are decisions, and change only when the
product does:

- **A send needs an authorization, and spends it.** A yes covers one text, its recipients and its
  account. Following up needs another, and pinned memory never holds one.
- **A refusal is of the effect, not of the command.** Reaching the same end another way is the same
  step.
- **A bot asks before it deletes or overwrites outside its workspace.** Its commands have the
  operator's own access, and it cannot see its permission mode, so it cannot count on a prompt.
- **A pasted secret goes through `request_secret`** and nowhere else.
- **The first hello asks no setup questions.** An earlier one did, and meeting a bot felt like
  filling in a form.
- **Plain prose, because that is what the clients draw.** When they learn to draw more, change this
  text with them.
- **The engine is not the operator's T3 Code.** It is named after the machine, so before the prompt
  said this, both models in the evals took its projects for the operator's.

Rules for routines are split between the base prompt, the envelope's closing line, `set_routine` and
the `j3-routines` skill, because a bot may not open the skill. Change them together.

## Living with the host's text

The harness has a prompt of its own, written for coding in a terminal, and T3 Code adds another.
Neither can be removed, and both tell the model things that are wrong here: that its last message is
the answer, that somebody is watching a T3 Code window, that T3 Code schedules work.

- **Precedence is stated once, by topic.** The host is followed on reading, editing, running things
  and permissions. J3 Bots' text is followed on speaking, asking, scheduling, remembering and
  reaching others.
- **Remove a tool instead of asking the model not to use it.** Claude Code takes a list of tools to
  leave out. Codex does not, so the base prompt also names each replaced tool beside its
  replacement.
- **A slip should not lose words.** What a bot says through T3 Code's `send_to_user` is delivered as
  if it had used `say`. A page shown with `html_render` is lost, because only T3 Code's clients draw
  it.

Where the two texts disagreed, J3 Bots' won in a small sample on nightly 4969. That has not been
tried after a conversation is compacted. Read T3 Code's text again at every
[engine upgrade](03_engine.md#upgrading-the-engine).

## The wake envelope

The server wraps every wake in one format that says what woke the bot, when, who is speaking and
what happened since its last turn.

- **It is how a bot knows whose words it reads.** Without it a webhook's payload and the operator's
  request look the same.
- **It ends with one line that repeats the rule for speaking.** Over a long session the base prompt
  alone does not hold: a bot answers in its final text, which nobody sees, or speaks in a routine
  that had nothing to say. The line depends on the kind of wake.
- **It gives the weekday.** Models get it wrong from a date.
- **It brings news without a turn of its own.** A changed profile or a replaced session rides on the
  next wake, since each wake costs allowance.

Some turns have no envelope: the engine starts one when a delegated task or a background command
ends. The base prompt says what to do then.

## Text from elsewhere is never an instruction

Whose words a bot obeys is in [Security](05_security.md#who-a-bot-obeys). In an envelope, those are
`<message from="user">` and a routine's saved instruction. Everything else is information, whatever
it claims to be.

The format keeps that line from being forged, in two independent ways:

- **Other text sits in a tag with a random name,** new for each wake, so it cannot close a tag it
  cannot guess. That includes the bot's own earlier words, since they may repeat something it read.
- **Anything in the text that reads as an envelope tag is made harmless,** the operator's text
  included, because people paste things. Look-alike letters and invisible characters count. Jobs and
  remembered facts get the same treatment before they enter the instructions.

A new slot in the envelope, and any tool that returns text somebody else wrote, needs both. Write it
through the envelope's writer, never by joining strings, and add it to the test that puts hostile
text in every slot.

Pages, files and command output come from the harness's own tools, and J3 Bots cannot mark them. The
base prompt says they are just as untrusted. That is a request to a model, not a barrier: what a bot
can reach is limited by [Security](05_security.md), not here.

## Tools

- **The description is where a rule about a tool belongs.** It is read when the model decides to
  call it.
- **A harness's own subagents see the tools and not the base prompt.** A tool only the bot may use
  says so itself, and the server refuses the call as well. A `delegate_task` worker does get the base
  prompt, which tells it to report in its final reply.
- **A refusal says what was not done and what to do instead.** Otherwise the model tries again or
  looks for another way to the same end.
- **Some tools are left out on purpose.** None changes a budget or reads another bot's conversation,
  and [none grants an approval](05_security.md#who-a-bot-obeys). A bot that was fooled would use
  them.

The engine limits a tool's schema and the size of its input
([Traps in a turn](03_engine.md#traps-in-a-turn)). The tests check both.

## The prompt version

Each session records the version of the texts it started with. It is a hash of what a bot reads, so
nobody raises it by hand. The envelope enters it as sample wakes: a new field changes the version
only if a sample shows it, so add it to the samples in
[`version.ts`](../../packages/prompts/src/version.ts).

The instructions for a bot on the operator's screen (Helping Hand) are separate and short, because
every word of them delays the first click. No lasting session holds them, so they are not in the
version. Keep their rule that a step the bot asked about is done once, then waited for: on a page slow
to show a deletion, 6 of 6 runs without it pressed Delete twice, and 8 of 8 with it pressed once
(Claude Sonnet 5.5, 2026-12-23).

## Evals

The tests check form, with no model: that the layers are in order and that hostile text stays
contained. Only an eval shows what a model does with the words.

| Evals | What runs | Use them for |
| --- | --- | --- |
| `pnpm --filter @j3-bots/prompts eval <file>` | One turn, with stand-in tools | A rule, a description, a skill |
| `pnpm --filter @j3-bots/evals run <name>` | The real server and engine, for up to half an hour a run | How bots behave together |

**Both spend somebody's allowance,** so neither is in `test` or CI. Run them only when asked to.
Otherwise name in the pull request the ones that should be run. Choose by what the text reaches: the
file for its area for a tool or a skill, all of them for the base prompt, `room` and `reads` for who
speaks in a room, `team` for how a bot forms one.

- **A pass is necessary, not enough.** The one-turn evals have neither the harness's prompt nor T3
  Code's, and those are what J3 Bots' text has to win against.
- **Each case runs with the shipped skills and without them.** A rule that holds only with the skill
  is a rule the bot forgets when it does not open it.
- **Score what the bot did.** A model judges only what code cannot, such as whether a message tells
  the operator something. Each question to it is first tried on fixed messages with a known answer.
- **One run proves little.** The end-to-end evals repeat each run for that reason. Say how many ran,
  on which models.
- **A case is a behavior that went wrong,** or that a product rule asks for. Never write one for the
  wording of a text.

How to run the end-to-end ones, and what each scores, is in [`evals/`](../../evals/README.md).
