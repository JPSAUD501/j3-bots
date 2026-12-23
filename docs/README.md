# J3 Bots docs

## Using J3 Bots

- [Install](operations/install.md): the one-command install, supported systems, connecting an AI, pairing, Raspberry Pi.
- [Operate](operations/operating.md): configuration, the service, logs, update and roll back, back up and restore, removal.
- [Reach your bots from elsewhere](operations/exposing.md): HTTPS, Tailscale, a domain, webhooks.
- [A bot's browser, secrets and connectors](operations/browser-secrets-and-connectors.md), with drafts of a [Google](operations/connector-google.md) and a [Slack](operations/connector-slack.md) connector that uses your own app.
- [What each part does](product/experience.md): the flows, from the first bot to routines, rooms and the browser.
- [Usage data](product/usage-data.md): what J3 Bots sends about how it is used, what it never sends, and how to turn it off.
- [What is new in each release](https://github.com/JPSAUD501/j3-bots/releases), which the apps also show as What's new.

## Working on J3 Bots

Start with [AGENTS.md](../AGENTS.md), which has the rules, the checks and what to read first for each area, and [CONTRIBUTING.md](../CONTRIBUTING.md). Follow the [documentation rules](../AGENTS.md#documentation) before you add anything here.

### How it works

- [Concepts](product/concepts.md): the vocabulary. Read this first.
- [Architecture overview](architecture/overview.md): the pieces and the boundaries between them.
- [Server](architecture/server.md) · [Engine](architecture/engine.md) · [Clients](architecture/clients.md) · [Browser](architecture/browser.md) · [Security](architecture/security.md)
- [Prompt architecture](prompts/architecture.md) · [Base prompt](prompts/base-prompt.md)
- [Design language](design/design-language.md) · [Themes](design/themes.md)
- [T3 Code as an engine](research/t3-code.md): what was observed on a running server and what was read in its source, with sources.
- [Decision records](decisions/README.md), being folded into the pages above.

In these pages, **Verified** marks what was observed on a running system, **Read** what was read in the source of the thing it describes, and **Assumed** what was reasoned and not checked.

### Runbooks

- [Releasing](operations/releasing.md) · [Release media](operations/release-media.md)
- [Performance](operations/performance.md): the budgets CI holds, and the speed bench.
- [The every-surface check](operations/every-surface-check.md): desktop and Android against one server, run by hand.
