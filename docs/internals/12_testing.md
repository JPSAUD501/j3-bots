# Testing

Rules for writing tests, and for asking for them in a review.

## What to keep

**Proof is not a permanent test.** Every fix is proved, and the proof goes in the pull request: a
command and what it printed, a temporary test, a capture. It becomes a test only when both are true:

1. It catches a realistic regression that the types, the schemas, lint and the tests already there
   would miss.
2. A person would meet it and it is worth stopping other work to fix, **or** it guards security, lost
   data, a turn that never ends, the protocol or a migration.

No new test is a valid outcome. Never test what the types guarantee, a trivial mapper, the wording of
a text, that a mock was called, or that something removed stays removed. When a feature goes, its
tests go with it.

- **Extend before you add.** A row in an existing table beats a new test, and a new test beats a new
  file.
- **One layer, the lowest where the regression shows.** Logic two clients share is tested once, in
  `client-runtime`.
- **A reviewer who asks for a test** names the regression it would catch and why nothing catches it
  now.

## What a test stands on

- **Real collaborators.** A double stands in only for a process, the network, the clock, randomness
  or the file system. Above the engine adapter that is the in-memory engine,
  `@j3-bots/engine-t3/testing`. Do not write another one: this one is held to what the real engine
  does by [the same scenarios](03_engine.md#conformance).
- **No sleeping, no polling, no retries.** Advance the test clock, or wait for a durable signal, such
  as a row or an event. A flaky test is fixed: the runner retries nothing.
- **The scripted agent for what needs the real engine and no model.** What each `[[script:…]]` does is
  in [agent.ts](../../packages/engine-t3/scripted-agent/agent.ts). It cannot resume a session by
  itself, as Claude Code and Codex can, so a turn that continues one that way fails on it.

## What `pnpm test` does not run

| What                                                                        | Where it runs                                |
| --------------------------------------------------------------------------- | -------------------------------------------- |
| `scripted`: the server on the real engine, with the scripted agent          | CI                                           |
| The desktop app's tests in `apps/desktop/test`                              | CI, on Linux                                 |
| `smoke:release`, `smoke:windows`: a built server, started and stopped       | CI. The first runs in each release too       |
| [Conformance](03_engine.md#conformance): the adapter against the real engine | By hand                                      |
| [The upgrade check](../operations/releasing.md#the-upgrade-check)           | By hand, or its workflow                     |
| [Every surface](../operations/every-surface-check.md): desktop, phone and server together | By hand                        |
| [Speed](../operations/performance.md#the-speed-bench)                       | By hand                                      |
| [Evals](../../evals/README.md): real models                                 | Only when asked, since they spend allowance  |

A pull request that touches the ground of one run by hand runs it and says so, or says that it did
not.

**Some tests skip themselves without a word.** Those that drive a browser need `J3_TEST_CHROMIUM`,
the path of a Chromium. The one that checks that another user of the machine cannot reach the server
needs `J3_TEST_OTHER_USER`, a user `sudo` can become. CI sets both. Those of a bot's hands on the
operator's screen need Xvfb. After a change to `packages/browser` or `apps/server/src/browser`, set
the first:

```sh
cd apps/server && node node_modules/playwright-core/cli.js install chromium
export J3_TEST_CHROMIUM="$(node -p 'require("playwright-core").chromium.executablePath()')"
```

On Windows the server runs only as the desktop app's child, so the tests of the service, its command
line's socket, uninstalling and `doctor` are left out there, in the root `vite.config.ts`.

## Reading a failure

[Development](../operations/development.md#when-a-check-fails) lists the failures that a machine
causes and a change does not.
