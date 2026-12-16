# AI accounts

Settings → Providers is where the operator connects the AIs their bots run on. Most people come here once, to sign in, and again when something stops working. A few come to point an account at a gateway, add a model by id or tune how often J3 Bots looks. The page serves both, in that order. The decisions behind it are [0108](../decisions/0108-the-operator-sets-up-each-ai-account-and-picks-a-bots-model-as-in-t3-code.md) and [0122](../decisions/0122-an-ai-accounts-variables-and-models-are-the-operators-and-j3-bots-checks-the-accounts-itself.md). The look is the [design language](design-language.md)'s.

## What a person sees first

1. **Whether bots can run.** One line: ready, or what is wrong and what to do ("Claude needs you to sign in").
2. **When the accounts were last checked.** "Checked 2 minutes ago", with **Check again** beside it. It is there so a person who just signed in elsewhere, or whose limit just reset, can see it without restarting anything. While a check runs, the line says so. If a check couldn't run, the line says that and the button stays.
3. **Each account, one row.** Its name, where it stands in plain words (connected, signed out, at its limit, not installed), and the one button that fixes it: sign in, install or try again. Nothing else is needed to get a bot working.
4. **Add account**, under the rows, for a second Claude or ChatGPT plan.
5. **The switches** that matter to everyone: suggest what to say next, and, on a server that installs its own copies of the programs, keep them up to date.

## One level down

Each account has its own **Advanced**, folded. In order:

- **Name.**
- **Program**, the executable it runs, empty for J3 Bots' copy or the one on the `PATH`.
- **Launch options**, with the warning that they can change what the account's bots may do.
- **Environment variables.** Rows of a name and a value, then **Add variable**. A saved value shows as "Saved", never as itself; typing over it replaces it, and the row's remove button takes it out. Names J3 Bots sets itself are refused, and the hint names them. This is how an account reaches a gateway or uses an API key.
- **Models added by id**, one per line, for a model the program runs that isn't in its own list.
- **Sign-in folder**, where the account keeps its sign-in, shown, not chosen.
- **Save**, which says first when saving restarts the account, and **Remove account** for one the operator added.

The page has one more **Advanced** at its foot, for what applies to every account:

- **Check your accounts**: every minute, 5 minutes, 15 minutes, every hour, or only when J3 Bots starts.
- **Compact a waiting bot's context**: before the cache expires (the default), when the bot is next woken, or never. Each choice has a line saying what it costs.
- **Compact in the background**: on by default, so a long conversation compacts without the bot stopping for it. Its line says it spends tokens even when the summary goes unused ([0191](../decisions/0191-the-engine-moves-to-t3-code-0-1-16-and-bots-compact-in-the-background.md)).
- **The provider connection**, in the app on the server's own computer only ([0066](../decisions/0066-connecting-an-ai-is-picking-the-account-you-have.md)).

## Android

Android shows the same first screen: the state, Checked … with Check again, each account with its one button, and Add account. It also has both Advanceds, except environment variables. Values like keys are long and awkward to type on a phone, and the web and desktop apps set them.

## What T3 Code has, and what J3 Bots does with it

J3 Bots runs T3 Code as its engine ([0001](../decisions/0001-t3-code-as-unmodified-engine.md)). Every row below is **Read** in T3 Code's source at `64fe9a6` (`apps/web/src/components/settings/`, `packages/contracts/src/settings.ts` and `providerInstance.ts`).

| T3 Code | J3 Bots | Why |
| --- | --- | --- |
| An instance per account, with a switch, Add and Remove | The same | [0108](../decisions/0108-the-operator-sets-up-each-ai-account-and-picks-a-bots-model-as-in-t3-code.md) |
| Status, version, Update | The same, in words | |
| When it was checked, and Refresh | Checked … and Check again, for all accounts | One line serves every account |
| Display name, binary path, launch arguments | Under the account's Advanced | [0108](../decisions/0108-the-operator-sets-up-each-ai-account-and-picks-a-bots-model-as-in-t3-code.md) |
| Home path | Shown, not chosen | J3 Bots' tools are written into it |
| Environment variables, sensitive ones in a secret store | Under the account's Advanced, every value sensitive | [0122](../decisions/0122-an-ai-accounts-variables-and-models-are-the-operators-and-j3-bots-checks-the-accounts-itself.md) |
| Custom models | Models added by id | |
| Favourites | Stars, in the model picker | [0108](../decisions/0108-the-operator-sets-up-each-ai-account-and-picks-a-bots-model-as-in-t3-code.md) |
| Hidden models and their order | Not offered | Stars put the models a person uses first, and nobody asked to hide one |
| Provider health check interval | Check your accounts | T3 Code's runs only while one of its own clients is in front of someone, so J3 Bots runs its own |
| Compact idle threads, environment-wide | Compact a waiting bot's context | |
| Background compaction, environment-wide | Compact in the background, on by default | A bot that stops to compact keeps the person waiting ([0191](../decisions/0191-the-engine-moves-to-t3-code-0-1-16-and-bots-compact-in-the-background.md)) |
| Compact idle threads and auto-compact window, per instance | Not offered | One setting covers it; additive later |
| Accent colour per instance | Not offered | A bot has its own colour; an account's would compete with it |
| Codex setup mode (shared or managed home) | Not offered | J3 Bots owns every home ([0019](../decisions/0019-codex-runs-with-a-home-of-its-own.md)) |
| Scope: project overrides of a provider | Not offered | J3 Bots has no projects; a bot's account is chosen in the bot's settings |
| Text generators (thread titles, commit messages) | Not offered | J3 Bots shows nothing they write |
| Usage limit sources (a hub, an HTTP source) | Not offered | Their accounts can't be matched to J3 Bots' accounts, so the numbers would land on the wrong one |
| Other harnesses (Cursor, OpenCode, ACP agents …) | Not offered | A bot on them couldn't speak ([0108](../decisions/0108-the-operator-sets-up-each-ai-account-and-picks-a-bots-model-as-in-t3-code.md)) |

The rule: offer nothing J3 Bots can't honour, and put nothing above the fold that a person who only wants their bots to work would have to read.

## The mock

[`mocks/ai-accounts.html`](mocks/ai-accounts.html) draws the page with one account's Advanced and the page's Advanced open, in the design language's tokens. Open it in a browser. It is a picture of the layout, not the app's code.
