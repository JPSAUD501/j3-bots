# 0182: A message shows whether its bot read it

**Status:** Accepted for 0.27.

## Context

The operator's message said where it stood only in words, and only when something was off: "Sending…", "Queued", "Didn't reach Wren". Once it was with the bot it said nothing, so a message the engine held behind a busy turn looked the same as one the bot was already working on. Chat apps answer the same question with ticks at the end of the bubble: sent, received, read. The operator asked for the same.

A message's delivery (`MessageDelivery` in `packages/contracts/src/entry.ts`) is decided by the server from its wakes and their dispatches ([Server: the wake pipeline](../architecture/server.md#3-a-dispatch-is-written-before-the-engine-is-called)). It was `delivered` only once each recipient's turn had started, and `pending` before that, including while the engine already had the message.

## Decision

**The operator's messages carry ticks at the end of their bubble: a clock while sending, one tick when J3 Bots recorded the message, two muted ticks when the engine has it, two strong ticks when the bot read it.**

- **Received is the engine's acceptance.** A message is `delivered` once every recipient's dispatch was accepted by the engine, or later: the engine has it, even waiting behind a turn or as a steer not yet taken. Before, it was `delivered` only once its turn had started.
- **Read is the bot's first work on it.** `delivered` carries `read: true` once, for every recipient, the turn that carries the message showed its first work, or completed. Work is what the engine records of the provider's own items in that turn: a step, a tool call, a request to the operator, speech, the turn's work line. The adapter reads each from the activity the engine records for the provider's turn items, not from J3 Bots' own state (**Read** at T3 Code `bc0f04d`; the adapter's mapping is `stepOf`, `toolCallOf` and `speechOf` in `packages/engine-t3/src/t3/Translate.ts`). `turn-started` comes earlier, when the provider turn begins, before the model has produced anything. A turn that starts and fails before doing anything is not read. A steer is read once the turn it steered took it (`steer-taken`) and then worked, or when that turn completed after taking it: the engine holds a steer back until its turn can take it ([Engine: the adapter's interface](../architecture/engine.md#the-adapters-interface)). On Codex the engine counts a steer as taken when it is sent, so read can come one step early there; the Claude Code adapter's `steered` claim, after an offer that failed, never makes a steer read without `steer-taken` (**Read** at `bc0f04d`, the existing `steer-taken` and `steered` docs in `events.ts`).
- **Recorded on the dispatch.** `dispatches.read_at` is set when the dispatch's turn shows its first work, or completes; a steer's, when it was taken and its turn works after that. A message's delivery reads it as it reads the dispatch's status, so a message stays read across restarts and recoveries. Migration 102 sets it for the dispatches whose turn had worked or completed, from `turns.last_activity_at`, and tells clients of every message that became read.
- **A room shows the least advanced recipient.** The operator's room message is received once every bot it woke has it, and read once every one read it. The label says so ("Read by everyone"). Who read it, one by one, is not shown: in a room of three bots, the answers say it sooner than a list would.
- **Strength, not a second color.** Received and read differ by how strongly the ticks draw in the bubble's own ink: muted for received, full for read. A blue tick reads as WhatsApp's and would fight every theme's accent: in Palco the accent is the text color, and in a derived theme the operator's bubble is the accent itself.
- **The words go where the ticks speak.** The line under a message no longer says "Sending…" or "Queued": the ticks say it. It still says what ticks cannot: a message that failed and can be retried, one not sent, one cancelled by a Stop, one the server never recorded, one waiting behind the bot's hello.
- **Where they sit.** Inside the bubble, after the words, on the last line when it has room and on their own line under it when not. A message whose files close it carries them on the line under it, where its delivery line is. The change from one state to the next draws the new tick in, and read brightens, at the app's own pace (`motion.slow`, `motion.state`); with reduced motion they change at once. Each set of ticks has a label for assistive technology ("Read", "Lida").
- **Version skew.** `read` is an optional field of `delivered`. An older client drops it, since the decoder ignores fields it does not know, and shows the message as delivered. A newer client of an older server never sees `read` and shows two muted ticks once the message's turn started. No protocol bump.
- **Telegram mirrors nothing.** Telegram draws its own ticks for a bot's chat, and the Bot API offers no way for a bot to mark the operator's message read outside a business connection (`readBusinessMessage`) (**Assumed**, from the Bot API's documentation; not tried). Telegram already shows the bot's thinking, with Stop, while it works.

## Costs

- **Read is a claim about the provider.** It says the bot's turn did something after the message reached it, not that the model attended to every word. A turn that only thinks before it ends without completing never reads as read.
- **A room hides who lags.** The least advanced recipient decides, and the operator learns which one only from who answers.
- **One more column, and a look at it on each event of a turn's work.** Each step, tool call or other work runs two indexed updates that find nothing once the turn's dispatches are read; only the first one writes.

## Rejected

- **Read at `turn-started`.** It is the moment the provider turn begins, before the model has produced anything, and it was already what `delivered` meant. Ticks that went straight from one to two strong would say nothing new.
- **Per-recipient ticks in a room.** A row of faces under each message adds weight to every bubble for a question the answers settle.
- **A blue read tick.** See Strength, above.
