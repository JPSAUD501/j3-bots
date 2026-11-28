# 0116: Settings connects the person's own T3 Code

**Status:** Accepted for 0.17. Amends [decision 0068](0068-settings-lists-what-the-bots-added.md).

## Context

Many people who run J3 Bots also run T3 Code for their own coding work. Since 0.1.12, T3 Code serves MCP to outside clients at `/mcp`, signed in with OAuth (dynamic registration and PKCE), with MCP Events for threads that finish, wait for the person, or a pull request that changes. A bot that reached it could hand coding work to the person's own projects and hear when it was done.

The connector path already covers what that needs, but three things stood in the way:

- **Nobody knew the address.** T3 Code's port is in its runtime file on the computer it runs on; the person rarely knows it, and a bot can't find it.
- **A bot can't add it.** On the bots' computer, T3 Code answers at plain HTTP on loopback. A connector's address must be `https:`, loopback is refused even with the person's yes, and a sign-in's requests never reached the person's own network ([Security: connectors](../architecture/security.md#connectors)). Across computers, a Tailscale address is in the person's own network, which a sign-in refused too.
- **Decision 0068** keeps Settings to listing what the bots added: adding is asking a bot.

## Decision

**Settings has a T3 Code page of its own. The server finds the person's T3 Code, and the person's press of Connect adds it as an ordinary connector, which signs in with T3 Code's own approval page.**

- **Its own page,** listed after MCP and skills on the web and desktop, not inside it. It shows only what the person looks for: whether T3 Code was found, one Connect, T3 Code's approval, then the connector's status, its 30-day approval and Disconnect.
- **Finding it is the server's job.** `t3code.find` reads where T3 Code's runtime file says it listens, else its default port, on loopback only, and reads its descriptor without credentials, no redirect followed, within three seconds. It never offers J3 Bots' own engine, by its port or its environment. Only `packages/engine-t3` knows where T3 Code keeps that file and what it serves ([Engine: the person's T3 Code](../architecture/engine.md#the-persons-t3-code)).
- **On another computer,** the person pastes the MCP URL T3 Code shows: `https:`, through T3 Connect or Tailscale HTTPS. The server checks what answers there as it is pasted, and says so before Connect is offered.
- **The press is the person's yes.** `t3code.connect` is a paired client's request, which no bot can make. It records the yes the address needs, loopback for one on the bots' computer, the person's own network for a Tailscale one, as the `connector-ask` card's answer does for an address in their network. A bot still can't add a loopback address.
- **It is a connector like any other.** All bots may use it, changed on its page under MCP and skills; its tools follow each bot's permission mode; its events wake a bot only through a routine the bot sets. No bot instruction, prompt line, skill or card is added for it.
- **The sign-in goes to T3 Code itself.** A connector added here signs in at its own origin, loopback or the person's network, as well as on the public internet; every other connector's sign-in stays on the public internet ([Security: the person's T3 Code](../architecture/security.md#the-persons-t3-code)).
- **No credit on the page.** J3 Bots' debt to T3 Code is in the README and the docs, not in Settings.

## Costs

- **A new approval every 30 days.** T3 Code gives outside clients no refresh token. When one ends, the connector needs the person, and its page offers one Reconnect.
- **A loopback connector is sent only to clients that ask for one.** A client of protocol 11 before 0.17.0 would refuse a connector whose origin is plain HTTP, so `connectors.subscribe` sends those only to a client that passes `withLoopback`. An older client doesn't list the person's T3 Code, and its card for a sign-in to it can't open the approval page.
- **The approval page on the bots' computer opens only there.** A phone or another computer can connect a T3 Code on the bots' computer only from the bots' computer itself, or by its `https:` address.
- **The Android app has no T3 Code page in 0.17.** The connector shows there as any other.

## Rejected

- **A row inside MCP and skills.** The page lists what the bots added; an offer the person acts on, with states of its own, crowded it.
- **Letting a bot add `http://localhost`.** A bot's yes to a loopback address is a model's word, which anything it read could forge; the press in Settings is the person's.
- **Reading T3 Code's secrets to sign in, as its own CLI does.** It reaches into the person's private data and skips T3 Code's approval, where they choose how much J3 Bots may do.
- **Making the approval code with T3 Code's CLI.** J3 Bots would choose the access level and depend on the CLI being on the server's path.
- **A curated gallery entry.** The address is found, not typed, and differs on each machine; an entry would add a form the person doesn't need.
