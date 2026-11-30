# 0138: A browser batch runs each step through its own tool

**Status:** Accepted for 0.21.

## Context

A bot works a page one tool call at a time: go to an address, click, type, press Enter, wait for the result. Each call is a round trip through the harness, the engine and the bridge, and each answer the bot reads costs tokens. A routine form of six fields takes six or more calls, though the bot knew every step before the first.

`browser_batch` lets a bot send those steps in one call. A batch would be cheap to build as a new path that drives the page itself. But the single tools already carry the browser's rules:

- the wait for the tab;
- the bot's lease, kept 5 seconds after a step;
- the person's hold on the tab;
- the notices a result carries;
- the time a step may wait;
- how a file goes up and comes down.

A second path would have to keep every one of them the same, and would drift from them as they change.

The person also needs to see what a batch did. Its work step is made by the engine adapter from the call's name and input, never from its result, so the step alone can say what the batch was to do, not how far it got.

## Decision

**A batch is a list of the single tools' own steps. Each runs through its tool, under the same rules, and the server keeps how far the batch got on its step.**

- **Steps.** A step is a `navigate`, `act`, `wait` or `dialog` step, with the arguments of `browser_navigate`, `browser_act`, `browser_wait_for` or `browser_dialog`, without `tab`. A batch holds at most 25. Every step is checked as its tool checks it before any runs. The tool's description says what it does and nothing about when to use it: that is the bot's choice.
- **Running.** The tab is found once. Each step goes through its tool, so it waits for the tab and holds the lease as a single call does, and the lease carries the bot from one step to the next.
- **Stopping.** The batch stops at the first step that fails, before a step while the person holds the tab, and when its time runs out. Nothing after that runs.
- **Time.** The steps have the call's 3 minutes, less 30 seconds kept for reading the page at the end. Each step's own wait is held to what is left. A step that outlasts it is told as one that may or may not have taken effect, as a lost call is.
- **The result.** One line for each step that ran, where it stopped and why, and the page at the end with its tree. A step with `snapshot: true` adds the page after it.
- **What the person sees.** The step lists the batch's steps by action and site, read from the call. The call is claimed for its turn as a connector's call is. How far it got (how many steps finished, and why the next one did not) is kept by the session and the call and applied to the step, as a phone step's details are. The conversation shows one row, "Used the browser · 6 steps", that opens to each step with its mark.

## Consequences

- A batch can do nothing a bot could not do with the single tools, and each rule of theirs holds in it as it changes.
- A batch's steps follow one another with no snapshot between them, unless the bot asks for one. A ref is good until the page changes, so a batch that clicks after a navigation uses one that is gone and stops there, saying so.
- How far a batch got is kept only for a call claimed for a turn. A subagent's batch runs on its own thread, which no turn of the session holds, so its step lists what it was to do, with no marks.
- `browser_batch_runs` is one more table, which the session's deletion takes with it.

## Alternatives considered

- **A path of its own, driving the page.** It would be faster to run, and every rule of the single tools would have to be kept twice.
- **Reading how far it got from the call's result.** The adapter makes a step from a call's name and input. Reading results for one tool would make that tool's step depend on output the engine may cut for transport.
- **Keying how far it got by the call's input.** Two batches with the same steps in one turn would share it. The claim names the call.
