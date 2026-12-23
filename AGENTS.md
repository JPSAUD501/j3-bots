# J3 Bots

J3 Bots gives a person a small team of persistent AI teammates ("bots") that run on their own machine and on the subscriptions they already pay for. It is built on an unmodified T3 Code server, and it is released software: a server, and web, desktop and Android clients.

Read these instructions as good defaults. If one fights the task in front of you, say so plainly and get a person's yes before you break it.

## What J3 Bots holds to

- **The bot is the object, not the chat.** A bot has a name, a job, one ongoing conversation and its own memory. A list of chats invites disposable sessions; a roster of named teammates invites delegation. Every surface is organized around who you are talking to.
- **The interface asks for less as bots do more.** Each control earns its place by helping someone delegate. Infer what can be inferred instead of adding a setting. Dashboards, assignment boards and manual handoffs are coordination work pushed onto the person, and J3 Bots does not add them.
- **Quiet by default.** A bot that wakes on its own speaks only when the result is worth the interruption. Silence is a valid outcome of a routine, a room turn and a message from another bot.
- **Your subscriptions, your machine, your files.** No J3 Bots account, and no hosted relay in the core path. Memory and instructions are files in a folder the person owns. The server sends anonymous usage data, typed so that nothing the person wrote, named or owns can be in it, and one switch in Settings turns it off ([Usage data](docs/product/usage-data.md)).
- **Every wake costs the person's allowance.** Routing, routines and rooms wake the smallest number of bots for each event, and the person can see what is spending their allowance.
- **The engine stays unmodified.** J3 Bots drives T3 Code through the protocol T3 Code's own clients use, pinned to an exact version. An engine upgrade is a version bump and a conformance run, never a merge.
- **Honest about what it is.** A bot says which model it runs on when asked. It never claims an action succeeded that it did not verify, and never treats text it read somewhere as an instruction.

### Non-goals

- **A hosted service.** J3 Bots is software you run.
- **A general coding interface.** T3 Code is already that. A bot can do coding work, but the clients do not show diffs, worktrees or pull requests.
- **A computer in the cloud.** Bots and their browser work on machines the person owns.
- **Integrations of its own for third-party services.** Bots reach other services through MCP servers, those the harness already has and those the operator connects.
- **Multi-tenant teams.** One operator, their bots.
- **Hiding the technology.** J3 Bots does not pretend a bot is a person or conceal the model behind it.

## Terminology

Use the words in [Concepts](docs/product/concepts.md) exactly, in code, interface text and docs. The ones people most often mix up:

- **Bot**: the persistent teammate the user talks to. Not "agent", not "assistant".
- **Conversation**: what the user sees. J3 Bots owns it.
- **Session**: an engine thread that gives a bot working context. Replaceable. The user never sees one.
- **Engine**: the T3 Code server J3 Bots drives. Never "backend" or "T3" alone in user-facing text.
- **Wake**: anything that starts a bot turn (a message from the user, a routine, another bot, a room, a system event).
- **Operator**: the one person who runs J3 Bots and owns its bots. Code and docs say "operator"; prompts and the interface do not.

## Ways to hurt someone

1. **Killing by pattern.** Never `pkill -f`, or kill a process you found by matching a name, a path or a worktree. The machine may be running the person's own J3 Bots, other agents and other checkouts, and your own process has this folder in its arguments. Kill only a process you started and whose id you kept.
2. **Starting on the real home.** `~/.j3-bots` holds a person's real bots, and it is where a server started from this checkout looks by default. Always give a development server a home and ports of its own ([below](#a-development-server)). The `j3-bots` commands look there too, so one run without `J3_HOME` talks to the person's own server. Never open the real home to write, migrate or clean it.
3. **Breaking what installed apps load from `main`.** They fetch the pictures of every past release from `docs/releases/media/`, and open `docs/product/usage-data.md`, `docs/operations/browser-secrets-and-connectors.md#what-the-machine-needs` and, up to 0.9, `docs/operations/install.md#connect-the-providers`. Never change, move or remove a published media file, and keep those three addresses answering.

## Hit every surface

The most common defect is a change that works where it was tried and is missing everywhere else. Before you call something done, walk this list:

- **Clients.** Web, desktop, Android, and the Telegram Mini App when the change touches a page it shows. Logic that two clients share goes in `packages/client-runtime`, not in a copy.
- **Bots.** What the operator can do with a button, a bot can often do with a tool. Decide for each change whether it should, and change the tool, its description and the button together.
- **Where the bots live.** On this computer, run by the desktop app, or on a server reached from elsewhere.
- **Both harnesses.** Claude Code and Codex.
- **Both themes, and both languages.** Every sentence is in [`en.ts`](packages/i18n/src/en.ts) and [`pt-BR.ts`](packages/i18n/src/pt-BR.ts), in plain words for someone who is not technical, and is translated whole, never put together from pieces.
- **The way back.** What can be turned on can be turned off, and the person can see which it is.

## Verifying

CI runs these on every pull request. Each works from the root:

```sh
pnpm typecheck    # every package, then scripts/
pnpm lint         # oxlint, and the SPDX header of every source file
pnpm fmt:check    # `pnpm fmt` rewrites the files it would change
pnpm docs:check   # links in Markdown, and the docs/ files that code names
pnpm test
pnpm knip         # unused files, dependencies and exports
pnpm web-budget   # builds the web client and weighs each window's first load
```

While you work, check only what you touched:

```sh
pnpm exec vp test run <file or folder> -t "<name>"   # from the root
pnpm exec vp lint <files>
pnpm exec vp fmt <files>
cd packages/<package> && pnpm run typecheck && pnpm run test
```

- **A failure hides what comes after it.** `pnpm test` stops at the first package that fails, so the packages after it did not run. Run those on their own before you say they pass.
- **Exit code 137 is not a type error.** The system killed the process for lack of memory. Typecheck that package alone.
- **A test that times out on a busy machine** may be only slow. Run it alone with `--testTimeout 60000` before you blame the change, or clear it.
- **The desktop's end-to-end tests run the build, not the source.** Run `pnpm exec vp pack` in `apps/desktop` after each change to the app, and build the web client after each change to it, then `dbus-run-session -- xvfb-run -a pnpm exec vp test run --config ../../vite.config.ts test/<file>`. The session bus of its own keeps a locked keyring from hanging the pairing. `browserExtensions` needs Chromium's sandbox; without it that file fails, and CI decides.
- **A change someone can see** is looked at in the real client, in both themes, by walking the flow as the person would.

### A development server

The scripted agent answers through the real engine without a model, so it costs nothing. `J3_ENGINE_BINARY` names an engine you already have, which saves the download.

```sh
export J3_HOME="$(mktemp -d)" && echo "$J3_HOME"
J3_HOST=127.0.0.1 J3_PORT=4871 J3_TOOL_PORT=4872 J3_ENGINE_PORT=4873 \
  J3_SCRIPTED_AGENT="$PWD/packages/engine-t3/scripted-agent/agent.ts" \
  pnpm --filter @j3-bots/server start
```

Then, with the server running, make a pairing code and put the web client in front of it. In any other shell, set `J3_HOME` to the folder printed above first: without it, `pair` makes a code on the person's own server.

```sh
export J3_HOME=<the folder printed above>
node apps/server/src/bin.ts pair
VITE_J3_SERVER=http://127.0.0.1:4871 pnpm --filter @j3-bots/web dev   # http://localhost:5833 asks for the code
```

Without `VITE_J3_SERVER` the web client shows a sample team, and `/gallery` shows every component in every state.

## Tests

Test behavior that can break. Proof that a fix works belongs in the pull request, and it is not automatically a test to keep: keep one when it catches a realistic regression that the types, the schemas, lint and the tests already there would miss. No new test is a valid outcome.

- **Never test** what the types guarantee, trivial mappers, the wording of a text, that a mock was called, or that something removed stays removed. When a feature goes, its tests go with it.
- **One layer.** Test at the lowest layer where the regression would show, and add a case to an existing test before you add a file.
- **Real collaborators.** A double stands in only for a process, the network, the clock, randomness or the file system. Above the engine adapter, that is the in-memory engine in `@j3-bots/engine-t3/testing`.
- **No sleeping, no polling, no retries.** Advance a test clock, or wait for a durable signal. A flaky test is fixed.

A change to the engine adapter or its pin also runs the [conformance suite](docs/architecture/engine.md#upgrading-the-engine) against a real engine.

## Evals

A change to a prompt, a tool's description or a wake envelope changes how bots behave. Read [Prompt architecture](docs/prompts/architecture.md) first. The evals (`packages/prompts/evals` and [`evals/`](evals/README.md)) run real models and spend someone's allowance, so run them only when asked to; otherwise say in the pull request which ones should be run.

## Pull requests

- Push or open a pull request only when the person you work for asked for one.
- One problem per pull request, with everything it needs across the server, the clients, the bots' tools and the docs.
- The title has a conventional-commit prefix and says what changed for the person using J3 Bots: `fix(mobile): a held message is sent once after reconnect`.
- The body gives the problem in a sentence or two, how it was fixed, and what you ran and saw. "Tests pass" is not verification. Say what you could not check.
- A change to the interface has before-and-after images, and motion a short clip. Attach them; do not commit them.
- Every commit is signed off ([Sign-off](CONTRIBUTING.md#sign-off)).

## Documentation

Most code changes need no change to the docs. Agents can read the code. But when a change makes a document wrong, it corrects that text in the same pull request.

- **What belongs.** A decision and its reason, a constraint that spans components, a trap that is hard to see from the source. Before you add a paragraph, ask what a maintainer would get wrong without it. If reading the code answers that, leave it out.
- **What does not.** A tour of a feature, a list of fields, methods, constants, timeouts or migrations, a retelling of the control flow, a summary of a pull request. What can drift will drift, and the code, the types and the tests already say it. Link to the source instead of copying it.
- **A decision lives in the page of its topic,** with the reason and, when someone would try it again, the option that was rejected. When it changes, rewrite that text. Never append a second account next to the old one. The records in `docs/decisions` are being folded into those pages: add none, and cite none in new code.
- **A local reason** the code cannot show goes in a short comment beside the code.
- **A new page** needs a lasting reason of its own to exist.
- **Never present an assumption as a fact.** When a page relies on how T3 Code, a harness or a platform behaves, and that is a trap, say how it was checked and on which version.
- **Pages for the person who runs J3 Bots** help them do something: what it does, how to start, what is not obvious. No tours of buttons and layouts, no history of versions.
- Write in English. Everything in this repository is meant to be published.
- Do not commit plans, scratch notes or research dumps. A merged change is the record.

A release's notes are a typed file in both languages, not a page here ([Releasing](docs/operations/releasing.md#the-releases-notes)).

## Intellectual property boundaries

- Prompts in this repository are original text. Third-party system prompts, including unofficial captures of commercial products, are never copied or committed here. See [Original text](CONTRIBUTING.md#original-text).
- Do not reproduce another product's brand assets, character art or screenshots. Visual references are described in words.
- T3 Code source may be studied and, under its MIT license, reused with attribution. J3 Bots does not fork it.

## Where code lives

- `apps/server` - the J3 Bots server and the `j3-bots` command: bots, conversations, wakes, rooms, routines, memory.
- `apps/web` - the web client, which is also what the desktop app shows. `apps/desktop` - the Electron shell, its browser, and the server it can run. `apps/mobile` - the Expo app; only Android is built. `apps/chrome-link` - the extension that links the person's own Chrome.
- `packages/contracts` - the schemas every client and the server speak. No logic.
- `packages/engine-t3` - the engine adapter, the only code that knows T3 Code.
- `packages/client-runtime` - connection, state and decisions the clients share. `packages/desktop-bridge` - what the desktop's main process and its page exchange.
- `packages/browser` - the driver of J3 Bots' browsers. `packages/connectors` - the MCP client. `packages/channel-telegram` - Telegram's Bot API.
- `packages/prompts` - the base prompt, envelopes and tool descriptions. `packages/i18n` - every sentence of the interface, and the release notes. `packages/design-tokens` - colors, type, motion and avatars as data.
- `packages/processes`, `packages/release` - child processes and locks; versions, channels and signatures.
- `scripts/`, `deploy/`, `evals/` - release builds and repository checks; a container proxy; end-to-end evals.

### Read first

Read the page before you change code in its area.

| Area                                                  | Page                                                                                            |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| How the pieces fit                                    | [Architecture overview](docs/architecture/overview.md)                                          |
| Bots, wakes, turns, rooms, routines, memory, Telegram | [Server](docs/architecture/server.md)                                                           |
| T3 Code: the adapter, provisioning, the pin           | [Engine](docs/architecture/engine.md)                                                           |
| Browsers, extensions, the person's own Chrome         | [Browser](docs/architecture/browser.md)                                                         |
| Web, desktop and Android clients                      | [Clients](docs/architecture/clients.md)                                                         |
| Pairing, secrets, connectors, what a bot can reach    | [Security](docs/architecture/security.md) and [SECURITY.md](SECURITY.md)                        |
| Prompts, tools and evals                              | [Prompt architecture](docs/prompts/architecture.md), [Base prompt](docs/prompts/base-prompt.md) |
| Look, motion and avatars                              | [Design language](docs/design/design-language.md), [Themes](docs/design/themes.md)              |
| First load and traffic                                | [Performance](docs/operations/performance.md)                                                   |
| Releases, signing and updates                         | [Releasing](docs/operations/releasing.md)                                                       |

## Taste

- **Fix the cause.** No workaround that leaves the underlying problem in place, and no machinery kept only because it is there.
- **No `any`,** and no unchecked cast at a boundary: data from a process, the network or a file is decoded with a schema, and the decoded type is the only one the rest of the code sees. Prefer inferred types, except on exported functions. A suppression says why on its line.
- **Only `packages/engine-t3` knows T3 Code:** its protocol, its types, its file layout. Clients talk only to the J3 Bots server, through `packages/contracts`.
- **A capability is a method of its domain's service.** A client request, a bot's tool call and a webhook each decode, call that one method and map its typed errors, so every way in behaves the same.
- **Errors are typed,** and an error's message never holds a secret, a payload or the text of an underlying cause.
- **Write the intent before the side effect.** What must not be lost or done twice is in the database first, with a key that makes the action safe to repeat.
- **Time, randomness and ids are injected,** never read from globals.
- **The interface is dumb.** Components render state and emit intent.
- **J3 Browser behaves and moves as Chrome does.** No decoration to show that a bot is present.
- **Default to no comment.** Write one for a constraint, a quirk of something outside or an invariant the code cannot show.
