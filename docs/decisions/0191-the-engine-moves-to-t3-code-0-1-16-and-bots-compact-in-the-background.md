# 0191: The engine moves to T3 Code 0.1.16, and bots compact in the background

**Status:** Accepted for 0.29. Amends [0122](0122-an-ai-accounts-variables-and-models-are-the-operators-and-j3-bots-checks-the-accounts-itself.md): Settings → Providers → Advanced gains a switch for background compaction.

## Context

J3 Bots 0.28 pins T3 Code 0.1.13. T3 Code has since published 0.1.14, 0.1.15 and 0.1.16, the one GitHub shows as the latest (**Verified** on 2026-12-15). J3 Bots pins only stable releases ([engine.md, Version pinning](../architecture/engine.md#version-pinning)).

0.1.16 brings **background compaction**, a beta setting of the engine, `backgroundCompactionEnabled`, off by default (**Read** at `64fe9a6`, `contracts/src/settings.ts`). With it on, a harness prepares a compacted copy of a session's context while a turn runs, once the context reaches 65% of the point where it would compact, and the engine swaps the copy in when a later turn starts, instead of that turn stopping to compact (`BackgroundCompaction.ts`, `BackgroundCompactionService.ts`, `ProviderTurnStartService.ts`):

- **Claude Code** forks the session, runs `/compact` on the fork in a separate process, and the next turn that needs it continues on the fork with the messages added since. A copy is dropped when the model changes, the session stops, or the harness compacts by itself first (`ClaudeAdapterV2.ts`, `prepareCompaction`).
- **Codex** gets its own asynchronous compaction (`features.async_compaction`), which compacts beside the turn and swaps at a step boundary (`CodexAdapterV2.ts`). It needs remote compaction v2, which Codex uses against OpenAI and against a proxy that supports it.
- The engine reads the setting at every turn and every compaction decision: Claude Code follows a change at once, a Codex thread at its next turn, and turning it off drops every copy prepared.

A bot works for long stretches with nobody watching, so a turn that stops to compact is a long pause in the middle of its work. The owner asked for the new engine with background compaction on by default.

Moving the pin also showed that the operator's idle compaction never reached a running engine. The adapter sends its live settings through a narrowed `server.updateSettings` whose patch listed only projects' overrides and suggested replies, and encoding a request drops every key its schema does not list. `idleCompaction` was written at provisioning and dropped on every change after, so a change reached the engine only at its next start.

## Decision

**J3 Bots pins T3 Code 0.1.16, and background compaction is the operator's choice, on by default, written into the engine as idle compaction is.**

- **The pin.** `engine.json` names `0.1.16`, commit `64fe9a6`, and the vendored contracts and the Effect catalog (4.2.0) move with it. Both Effect patches were made again: T3 Code's for `@effect/vitest`, and J3 Bots' for the Windows `taskkill`, which 4.2.0 still runs from the search path.
- **The setting.** `Settings.backgroundCompaction`, a boolean, on for every server (migration `0107`). The server hands it to the engine as a stream (`EngineOptions.backgroundCompaction`). Provisioning writes it as `backgroundCompactionEnabled`, and a change while the engine runs is written with `server.updateSettings`, as suggested replies and idle compaction are.
- **The live settings reach the engine.** The adapter's patch is one schema, `SettingsPatch`, with `idleCompaction` and `backgroundCompactionEnabled` added, and the code that writes a live setting takes that type. A key outside it is now a type error instead of a key dropped on the wire. A conformance case changes both settings while the engine runs and reads them back from the engine's settings.
- **Where it is shown.** Under Settings → Providers → Advanced, below "Compact a waiting bot's context", on the web and on Android: "Compact in the background", with a hint that each summary uses the operator's AI plan. A client shows no switch to a server that does not report the setting.
- **Grok's default instance is gone.** 0.1.16 retired the engine's Grok driver, so J3 Bots no longer names it among the default instances it turns off.
- **The adapter follows what else 0.1.16 changed** ([engine.md](../architecture/engine.md) has each, **Read** at `64fe9a6`):
  - A Codex steer counts as taken only once Codex has recorded it, as a Claude Code steer does once the CLI echoes it.
  - The engine delivers again a delegated task's report that a run never read, so the adapter tells such a report as left in that run only once the engine will not deliver it again.
  - A usage-limit continuation is predicted only for a session still on the account that hit the limit.
  - A file Codex adds or deletes is recorded as a Git patch; the approval card takes the file's contents back from it.
  - The engine's tools for linked machines are now listed to every session; Claude Code's tool list leaves them out, as it leaves out the engine's browser tools.
  - A required multiple-choice question with a minimum number of choices takes no typed answer, as in T3 Code's own client.
  - An update the engine runs with its own installer (no command) is offered, as T3 Code's own client offers it.
  - The engine now takes files of up to 2 GiB from a client on the same machine; the adapter keeps 50 MiB, and a larger file reaches the bot through its workspace, as before.

The contract grows additively: `Settings.backgroundCompaction` and the matching field of `settings.update`. Protocol 11 is unchanged.

## Costs

- **Each prepared copy is a request on the operator's plan.** A Claude Code copy is a `/compact` run on the fork with the session's model. A copy the bot never uses, because its work ended first, the model changed or the copy would not fit, was paid for and thrown away. The hint says so, and the switch turns it off.
- **A Claude Code session needs its compaction point.** The engine starts a copy only when it knows where the harness would compact. J3 Bots sets no auto-compact window for its instances, so the engine asks the running harness, and a session it cannot ask prepares no copy (**Read** at `64fe9a6`, `ClaudeAdapterV2.ts`).
- **It is a beta of the engine.** T3 Code labels it beta and keeps it off by default. J3 Bots turns it on for every operator, so a fault in it reaches bots first. Turning the switch off takes the engine back to compacting in the turn.
- **A rollback restores the snapshot.** 0.28 runs 0.1.13, which the record of the newest engine release refuses to start on data 0.1.16 ran on ([0077](0077-the-engine-moves-to-t3-code-0-1-13-and-no-older-engine-starts-on-its-data.md)). `j3-bots update --rollback` puts back the snapshot taken by the update, so what bots did after it is lost.
- **Only the Claude Code path was seen working, and not in J3 Bots.** **Verified** on 2026-12-15 on the owner's own T3 Code (`0.1.17-nightly.20261215`), with Claude Code through a proxy endpoint: a copy started and was ready about eight minutes later. In J3 Bots, the conformance suite checks that the setting reaches the engine and changes while it runs, on the scripted agent, which prepares no copy. The Codex path rests on the engine's code (**Read**).

## Rejected

- **Off by default, as in T3 Code.** A person in T3 Code sees the pause and can press compact; a bot's operator is usually not watching. The owner asked for it on.
- **Always on, with no switch.** The copies cost requests the operator pays for, and a beta needs a way out.
- **Per-account switches.** The engine has one setting for every harness, and one switch covers what the owner asked for.
- **Sending T3 Code's whole settings patch from the adapter.** It would carry every key the engine has, including ones J3 Bots must not change while the engine runs. The narrowed patch stays, and the compiler now holds the line between them.
