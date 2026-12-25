# Engine

The engine is a T3 Code server that J3 Bots downloads, configures, starts and drives, and never
modifies. Why, and why through the protocol T3 Code's own clients use, is in
[Architecture](01_architecture.md#the-engine-is-used-unmodified). This page is about living with it.

Unless a line says otherwise, what it says of T3 Code was read in its source at the pinned version,
0.1.16, or seen by running it. Check it again when the pin moves.

## The pin

[`engine.json`](../../engine.json) names one version, its commit and the SHA-256 of its archive for
each platform.

- **It is exact, never a range.** An engine that answers as another version, or speaks another
  protocol, is refused as `incompatible`, and restarting it does not help.
- **The digests are the pin as much as the version is.** A release rebuilt under the same name is
  refused.
- **`pnpm vendor:t3-contracts` writes the vendored contracts and the digests.** A weekly job runs it
  again and fails on any difference.
- **A J3 Bots release pins a stable T3 Code release.** `main` may pin a nightly between releases.
- **`J3_ENGINE_BINARY` skips the download and its digest.** The version it answers with is still
  checked.

## An engine of its own

The operator may run their own T3 Code on the same machine. J3 Bots never changes or stops it, and
reads only where it listens, so that it can be added as a connector. The engine has its own data
folder under the home, listens on loopback, and runs as a child of the server.

- **T3 Code's service installer is not used.** It allows one service per user and refuses a second
  data folder.
- **Its variables are chosen, not inherited.** Only the ones listed in
  [`Command.ts`](../../packages/engine-t3/src/t3/Command.ts) pass. A new one a harness needs has to
  be added there. `DO_NOT_TRACK` is left out on purpose, since it would reach every command a bot
  runs.
- **Its built-in accounts are written turned off.** Left out of the settings, T3 Code adds them
  again and probes the operator's `~/.claude` and `~/.codex` at every start (seen on 0.1.11).
- **The home cannot be inside a Git checkout.** T3 Code would take every workspace for part of that
  repository and start making checkpoints in it.
- **A leftover engine is stopped only when it is certainly J3 Bots'.** The port must answer with the
  environment id J3 Bots recorded, and the recorded process must still be serving this data folder.
  Anything else on the port is somebody's, and the engine reports the port as taken.
- **On Linux a harness is not a child of the engine.** T3 Code starts it in a systemd scope of its
  own when it can, so the engine's process tree does not show every process.
- **On Windows there are no signals.** The engine runs in a job, which ends everything the engine
  started once the engine has ended or been stopped.

This separates configuration. It is not a sandbox. `gh`, T3 Code's machine policy in
`/etc/t3code/policy.json` and the operator's own files stay shared. On Windows, Codex asks the
system for the user's folder, so it still offers the skills in the operator's `~/.agents/skills`
(seen with Codex 0.171.0).

## Provisioning

Before each start, J3 Bots writes the engine's settings and one config folder per AI account
([`Provision.ts`](../../packages/engine-t3/src/t3/Provision.ts)). The harness of an account sees that
folder in place of `~/.claude` or `~/.codex`.

- **While the engine runs, its settings change through its API.** The engine writes the same file, so
  J3 Bots never edits it then. What it still writes itself is the base prompt for Codex, linked
  skills, a new account's folder and an account's variables.
- **Write only what J3 Bots owns.** The harness keeps its sign-in and state in the same files, so
  they are edited, never replaced. A harness config that cannot be read turns off that account and
  is left as it is. An engine settings file that cannot be read keeps the engine down. Neither is
  overwritten with a fresh one, because that could throw away a sign-in.
- **A change to an account interrupts its bots.** The engine closes that account's harness, with the
  work on it, and builds it again. A changed key or address of the shared connection restarts the
  whole engine.
- **Codex runs with an empty home folder,** and its commands get the real one back. Otherwise it
  offers every bot the skills and plugins in the operator's home, whatever `CODEX_HOME` says.
- **Settling threads by age stays off.** A settled thread loses its automatic resume after a usage
  limit.
- **Background compaction is on,** though T3 Code ships it as a beta that is off. Nobody watches a
  bot, so a turn that stops to compact is a long silence. Each summary costs a request, used or not,
  so the operator can turn it off.
- **J3 Bots checks the accounts itself.** The engine repeats its own check only while one of its
  clients reports a person in front of it. Pretending to be one was rejected, since it could start
  other work the engine keeps for that case.
- **The tools' server is called `j3`, with no dot.** With a dot in the name, Codex's calls lose the
  thread they came from, and J3 Bots could not tell which bot is speaking.

Only Claude Code and Codex are offered. T3 Code runs others, but there J3 Bots cannot give a bot its
tools and instructions, and a bot without `say` is mute.

An account's folder is always J3 Bots' own. Pointing one at the operator's `~/.claude` was rejected:
their hooks, memory and servers would reach every bot, and J3 Bots would be editing their files. A
bot never moves to another account by itself, since that would spend a subscription nobody chose.

An effort level is sent only while the engine lists it for that model. Codex fails the whole turn on
one it does not know.

### J3 Bots' own harnesses

When a harness is missing, J3 Bots downloads its own copy, checks the maker's SHA-256, and gives the
engine the path. One the operator installed changes only when they press Update. The makers' install
scripts and a global npm install were rejected because they write into the operator's own setup.
Putting the copy first on `PATH` was rejected because bots' commands get that `PATH` too, and because
each new version would need an engine restart, which ends every bot's work.

- **A copy is moved into place before it first runs.** Windows refuses to rename a folder while
  something holds a file in it, and a new executable is held for a moment after it runs.
- **A new version waits until no bot is working on that harness,** and goes back if the engine does
  not show it running.

## Traps in the protocol

The adapter handles these. A change to it has to keep handling them.

- **Sequence numbers count the whole engine.** A gap in one thread's is not a lost event.
- **Resuming may answer with a snapshot.** It says what is there now, not what happened. The adapter
  reports it as `replaced`, and the server compares by stable ids.
- **An error does not prove that nothing happened.** Send the same command again with the same key.
  Only when that cannot settle it is the outcome `EngineIndeterminate`.
- **A refused key is spent.** The engine keeps the refusal for good, so a new attempt needs a new
  key. The exception is a refusal for the permission mode, which leaves nothing behind.
- **Only one error means a thread is gone.** Others can look like it and pass. Taking one for a lost
  thread would replace a bot's session for nothing
  ([`missingThread.ts`](../../packages/engine-t3/src/t3/missingThread.ts)).
- **The engine's credential is a shell as the server's user.** It lasts 30 days and does not renew
  itself. J3 Bots makes a new one before it ends, or when it is refused. It never belongs in a log.

## Traps in a turn

- **"Start now" can still queue,** behind a turn the engine began itself, or right after a turn has
  ended, until the engine has finished recording it. Do not read the answer as "running".
- **A steer may become something else.** It can join the turn, start one of its own, go back to the
  queue or be dropped. Its fate is known only when the turn ends.
- **A steer can bring an ended run back.** Some harnesses steer by restarting. The end of a run is
  held until the stream shows the steer. Without that, 2 of 8 rounds lost the answer on 0.1.13.
- **A steer that reads as a slash command is queued,** since the harness would run it as one.
- **A message can release a Stop's hold on the queue.** One marked as coming from T3 Code's web or
  mobile client does, so J3 Bots marks its own as the server's.
- **Interrupting a run loses the result of a task it handed off.** Never interrupt to end a turn
  that has already delivered.
- **The engine starts turns nobody asked for,** when a delegated task or a background command ends.
  Only a delegated task names the turn it continues.
- **A subagent's call belongs to no turn.** Claude Code's is recorded on a thread of its own, so
  J3 Bots' tools refuse it. That Codex's is too has not been checked.
- **A tool input over 16,384 bytes is replaced by a summary,** and the call can no longer be matched
  to its turn. J3 Bots' tools refuse earlier, at 12,288, and say so.
- **One tool whose schema is not an object loses them all.** Claude Code then drops the whole `j3`
  server, `say` included (seen with 2.1.330 and 2.1.332).
- **Progress does not extend a tool call's time limit,** in Claude Code 2.1.330 or in Codex 0.171.0.
  The limit J3 Bots configures has to stay above its longest call.
- **An idle session is unloaded after two minutes** when its harness can resume it. A bot's changed
  instructions wait for that ([Prompts](07_prompts.md#what-goes-where)).
- **An approval shows only a summary.** The exact action comes from another item. When there is
  none, say it is not exact instead of showing the summary as the command.
- **Supervised Codex cannot write even after a yes.** The command runs, still in a read-only
  sandbox.
- **"Allow for this session" is not offered on Claude Code.** What it suggests for that may change
  the permission mode.
- **The engine always adds its own instructions and tools.** They were about 22,000 tokens of each
  Claude Code call on nightly 4969, and no setting removes them. [Prompts](07_prompts.md) says how a
  bot is kept on J3 Bots' own.
- **Claude Code deletes transcripts after 30 days,** so a session quiet for longer may not resume.
- **The engine does not limit how many turns run,** and a thread slows down as it grows. Both limits
  are J3 Bots' own ([Turns](02_turns.md)).

## Upgrading the engine

An upgrade is a pull request of its own. Types catch most of what moved. The rest is the list below.

1. Set the version and commit in `engine.json`, then run `pnpm vendor:t3-contracts`.
2. Move the catalog's Effect packages to the versions T3 Code uses at that commit, and make the
   patches in `patches/` again for them.
3. Fix the type errors. They should all be in `packages/engine-t3`.
4. Read what types do not show:
   - T3 Code's list of built-in accounts against the ones J3 Bots turns off;
   - how it reports an account it has not checked yet;
   - new instructions or tools it gives the model, against the tools J3 Bots removes and the base
     prompt;
   - every comment in `packages/engine-t3/src` that says **Read** at the old commit. Each names the
     T3 Code file it relies on, such as a refusal known only by its words or how long a first check
     may take. Read it at the new commit and change the id.
5. Run both conformance runs.
6. By hand, try a message sent while the engine is in a turn it began itself, Stop with messages
   queued, a message sent during a Stop, a turn that fails before it starts, and an attachment.
7. Before a release, repeat the main flows with real Claude Code and Codex. This spends allowance,
   so ask first. It is the only check of steering without a restart, of resuming a harness's own
   session and of a subagent's call.
8. Run the [upgrade check](../operations/releasing.md#the-upgrade-check).

**The engine's migrations only go forward.** An older engine on newer data logs a warning, starts,
and fails later. So the server records the newest engine that opened the data and refuses to start
an older one ([`EngineRelease.ts`](../../apps/server/src/engine/EngineRelease.ts)). Going back means
restoring the snapshot the update took. A data folder per release was rejected: a bot's sessions
would be lost at every update.

## Conformance

```sh
pnpm --filter @j3-bots/engine-t3 test:conformance
pnpm --filter @j3-bots/engine-t3 test:conformance:policy   # Linux, needs sudo
```

The first runs the pinned engine with a scripted agent, so it uses no model and no allowance. The
second runs it under a machine policy that forbids the wider permission modes, in a mount namespace
of its own, so the machine's real policy is not touched.

**No CI job runs either.** Whoever changes the adapter or the pin runs them and says so in the pull
request.

[`scenarios.ts`](../../packages/engine-t3/conformance/scenarios.ts) also runs in `pnpm test`,
against the in-memory engine that the server's tests use. That is what makes the double trustworthy:
a behavior the server relies on goes in there, so both engines must show it. What only a real
process can show, such as a restart, goes in `real.conformance.ts`.
