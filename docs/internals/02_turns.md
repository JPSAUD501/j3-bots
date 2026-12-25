# Turns

A turn starts from a wake. The entry that caused the wake and the wake are written in one
transaction. The dispatcher waits until the bot's session can take it, writes a dispatch, and only
then calls the engine. Every rule below keeps one promise: work is neither lost nor done twice,
whatever crashes in between.

The code is in [`apps/server/src/turns`](../../apps/server/src/turns). Rooms add rules of their own
([Rooms and teams](04_rooms-and-teams.md)).

## The dispatch is written before the call

A dispatch holds the exact envelope, the session and the audience, and none of them changes
afterwards. Its id is the engine's idempotency key. If the reply is lost, the recovery sends the
same input again under the same key, and the engine applies it once.

- **Only a proof frees the wakes.** They go back to waiting only when nothing can have been applied:
  the dispatch was never sent, the engine was unreachable before the call, or it refused in a way
  that leaves no receipt. A plain rejection spends the key. A timeout proves nothing.
- **An unknown answer is never sent as new work.** That would run the message twice. After a bounded
  recovery the dispatch fails where the operator sees it, with a Retry, which is a new wake.
- **A late delivery is legal.** A dispatch that failed as unknown can still land. Every step that
  reads a failed dispatch must allow for it.
- **A dispatch has one audience.** Wakes for two places never share one, so a turn always speaks to
  one place.
- First sends belong to the dispatcher, which checks the turn budget. Sends of a key already used
  belong to the recovery, which does not. A path that makes a first send from the recovery goes past
  the budget.

## What an answer promises

Commits do not wait for the disk. SQLite runs with `synchronous = NORMAL`, because with `FULL` each
commit holds the event loop until the disk answers, which on a busy hard disk is seconds. So a power
cut can take back the newest commits.

- **Wait where it matters.** Before anything leaves that cannot be taken back, wait for
  [`Durability`](../../apps/server/src/persistence/Durability.ts): a call that gives work to the
  engine, a message to Telegram, a deleted file, an answer to a client. Never wait inside a
  transaction.
- **An answer means it is on the disk.** A client forgets its own copy of what it sent once the
  server answers. Requests that only read, or write only what may be lost, are listed in
  [`reads.ts`](../../apps/server/src/rpc/reads.ts) and skip the wait. A request missing there is
  only slower. A request listed there by mistake can lose data.
- **In the server's process, only SQLite may open and close `j3.sqlite`.** On POSIX, closing any
  handle of a file releases every lock the process holds on it, SQLite's too. The one handle the
  server needs of its own is opened before SQLite's and closed after it.
- **Change numbers jump at each start.** A client may hold a number that a power cut took back.
  Without the jump, that number would go to another change and the client would miss it.

## Workers reconcile, they do not listen

Each worker's pass reads what is due from the database, acts, and records what happened. A signal
only makes the next pass come sooner. Losing one must never lose work, so do not put data in a
signal.

- **One item's failure holds nobody else.** A session that is not ready, or a row that does not
  decode, is put off alone. Waiting in the pass until it recovers would stop every bot.
- **Work that is safe to repeat has no retry limit**, such as an answer to the engine's question. A
  count that ran out while the engine stayed up would wait for a restart that may never come.
- **Every waiting state has a deadline or an event that ends it.** A session the engine called busy
  gets a deadline, not a mark: the event that would clear a mark may have come already.

[`SessionGate`](../../apps/server/src/turns/SessionGate.ts) puts everything sent to one session in
line. It is only a lock in memory. Order survives a restart because each step reads its state from
the database inside the gate. Do not hold it while waiting for an event.

## Who may enter a running turn

The server holds wakes itself and never asks the engine to queue. The one thing sent into a running
turn is the operator's own message, and only when the turn has that message's audience. Anything
else waits: a private message inside a room's turn would be answered in the room.

What the engine answers to a steer is no proof that the bot read it
([Engine](03_engine.md#traps-in-a-turn)). Never count a steer as the operator's word until the
events show that the turn took it.

A quiet turn, started by a reaction alone, takes no steer. It shows nothing unless the bot speaks,
and the operator's message deserves a turn that shows its work.

## Stop

A Stop is stored first and carried out by a worker, so it survives a restart. It cancels the waiting
wakes in its scope and fences dispatches not yet accepted.

- **Confirm from events, not from the reply,** which comes before anything has ended. A Stop settles
  when the engine's state shows nothing left running, and it is sent again while something is.
- **A session with an unsettled Stop takes nothing new.** The engine's stop only holds its queue,
  and J3 Bots then cancels what is in it, one command each. A dispatch sent in between could be
  cancelled with the rest, or run, if another client's message lets the queue go.
- **The engine's stop ends a whole session.** A room's Stop therefore waits while the same session
  works for another audience. Meanwhile the operator may still steer that other turn, or their word
  would wait on a turn they are talking to.
- **What it covers goes by sequence, not by time.** Work is covered when its dispatch was written
  before the Stop. Two writes in one millisecond, or a clock set back, would make new work look
  stopped.
- **Stopped work starts nothing.** `Wakes.record` writes no wake whose cause a Stop covers, so give
  it the true cause. Anything else a turn starts, such as a bot or a room, checks `workStopped` in
  the transaction that saves it.

Some harness work ignores the engine's stop. Then Stop becomes Force stop, which ends the harness's
process. It is one button that changes, since the operator cannot know which of two would apply.

## Work that outlives its turn

A turn can end with a background task still running, and the task wakes the bot later. That turn
goes on with the first one's work, so it counts its hops and its Stops. Treating it as a fresh start
would let bots keep each other busy past every limit.

The engine can deliver a delegated task's report into whatever turn is running, even one with
another audience. The server brings that report back as a wake for the audience that asked for it.
Letting the bot answer the other audience from the turn it is in was rejected: a turn has one.

A known limit: a report handed over just as that turn completes can be answered twice. The engine
sends it again as a turn of its own and records nowhere that the first hand-over failed (read in the
code of 0.1.16).

## Waiting on the engine

- **Held queues.** The engine holds a session's queue after a restart, a provider's error or a Stop.
  The server resumes each hold once, never while a Stop is unsettled.
- **Usage limits.** The engine continues a turn at the reset the provider's error names. For Codex
  that is the latest reset of every spent window, credits too, which can be weeks after usage is
  back (seen on a real account in December 2026). The server reads the usage windows and continues
  the turn earlier.
- **Rotation.** A main session is replaced after a number of turns, because each turn makes the next
  one cost the engine more. A full context is not a reason: the harness compacts its own. This
  rotation waits for a quiet moment, and the old session takes new work until then. Rotation for any
  other reason holds new work for the new session.
- **Changed settings.** A session takes no turn from the server until the engine has the bot's
  current settings. Otherwise a turn could start in a permission mode the operator had lowered.
  A known limit: when a send's answer is lost and the settings change before it is resolved, the bot
  can take no work for up to a day, until the recovery gives up on that send. Resending it or going
  past it was rejected, since the engine could then run it on the old settings.

## Suggested replies

A bot can put a suggested reply on its message. When it does not, the client may offer the harness's
guess. The harness guesses from the whole session, which also holds rooms, teammates and envelopes,
so a guess can carry words from one audience into another. It is offered only after a turn that took
nothing but the operator's messages, in the bot's own conversation. A teammate's turn the operator
steered does not count. Do not widen this.

## Routines

A run is a wake with a side session of its own, so it neither blocks the bot nor fills its context.
The main session did not see it, and learns what it said from a note in its next envelope. That is
why a run cannot use `ask`: the answer would wake a session that never saw the question.

- **A missed run is not replayed.** After the server was down, only the latest due run can happen,
  and only while it is nearer than the next one. The rule follows the schedule's own spacing, so a
  daily digest runs hours late and an hourly check does not. A one-time routine always runs.
- **A failed run is tried again only while the bot has said nothing.** After that, a retry would say
  it twice. A step of a longer routine is tried again only if its turn never started.
- **Steps are J3 Bots' wakes, one side session each.** The engine's workflows were rejected: they
  would start turns outside the budget, the Stops and the usage limits, in threads that are not the
  bot.
- **A step ends when its turn does.** Waiting for its background work would hang a run whose step
  started a server.
- **A page watch compares the words in one part of a page**, and a second read must confirm a
  change. It uses a plain request when the page's text arrives that way, and says honestly what it
  is. It never works around a site's check: it stops, and says why.
- **A webhook's secret is in its address.** Nothing may log that path. An unknown routine and a
  wrong secret get the same answer. A call made while the server is down is lost.
