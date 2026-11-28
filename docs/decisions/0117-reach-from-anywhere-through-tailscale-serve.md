# 0117: Reaching the bots from anywhere goes through the operator's own Tailscale Serve

**Status:** Accepted for 0.17.

## Context

Until 0.16 a phone reached the bots only where the computer they run on was reachable: on the same network, with the desktop app's "Use from your phone" or a server on `lan`, or through a domain behind a proxy or a tunnel the operator set up. Away from home, a person with the bots on their own computer had no way in that they did not build themselves, and the plain HTTP of a home network keeps a browser from installing J3 Bots as an app.

Tailscale is what many people already use to reach their own machines: a private network of their own devices, free for personal use, with a name for each machine under the tailnet's `ts.net` domain and HTTPS certificates for it. There were three ways to use it:

- **The operator's own Tailscale in front of the server**, with `tailscale serve`, which ends HTTPS for the machine's tailnet name and passes requests on to a local port.
- **A Tailscale node inside J3 Bots** (`tsnet`), a second machine on the tailnet with its own sign-in, state and updates, built in Go.
- **Tailscale inside the Android app**, which puts a second network stack in the phone app and keeps it patched.

## Decision

**J3 Bots adds one route in the Tailscale the operator already runs, `tailscale serve` from the machine's tailnet name to the client listener on `127.0.0.1`, and removes it. It never runs Tailscale as root, never makes its user Tailscale's operator, and never turns on Funnel.**

- **The route.** HTTPS on Tailscale's port 443 for the machine's name, or 8443 when something else holds 443, whose only handler, `/`, passes requests on to `http://127.0.0.1:<the client listener's port>`. A route is J3 Bots' only when it is exactly that: anything else on the port is someone else's, and J3 Bots never changes or removes it. When both ports serve something else, it says so and leaves them.
- **Read, not remembered.** The server keeps no record of having turned the route on. It reads Tailscale's state and serve configuration from its command line (`status --json`, `serve status --json`), as it starts, when asked, and when a change is made, and the route is on exactly while Tailscale serves it.
- **The operator's hands where root is needed.** The server runs `tailscale` as its own user. Where Tailscale refuses that user, as on Linux, it gives the one command to run, `sudo tailscale serve --bg --https=443 http://127.0.0.1:<port>` (on Windows, the same in a terminal opened as administrator), and carries on once Tailscale has the route. Making the user Tailscale's operator would let every process of that user, the bots included, change Tailscale.
- **Private only.** J3 Bots never runs `tailscale funnel`. Serving its port again removes Funnel from it, so turning the route on makes a route Funnel published private again; a public route is shown in red in Settings and is a problem in `j3-bots doctor`.
- **Checked steps, in order.** Installed, its daemon running, signed in, approved, at least 1.104.4 (which fixes Tailscale's bulletins TS-2026-014 to TS-2026-017, **Read** in those bulletins), HTTPS on for the tailnet, then the route. Each missing step is said in one sentence with one fix: in Settings → Devices ("Use your bots from anywhere"), in `j3-bots tailscale status|on|off` and in `j3-bots doctor`'s Tailscale line.
- **The name on the client listener.** Over plain HTTP the listener answers the machine's tailnet name only for a request whose TCP peer is loopback, while Tailscale serves the route under that name ([Security](../architecture/security.md#j3-bots-own-surface)). Pairing and device tokens work as at any other address: the name opens nothing.
- **Pairing carries it.** A pairing code's addresses list the tailnet origin first, after `publicOrigin` when one is set, and the card's Pair a phone puts it in the QR code. A webhook's address never takes it, as only the tailnet reaches it.
- **No sign-in for Tailscale in J3 Bots.** The person signs in to Tailscale in Tailscale. J3 Bots opens the page Tailscale gives, or names the command that prints it.

## Consequences

- **Nothing new runs and nothing new is installed by J3 Bots.** Tailscale's updates, sign-in, keys and certificates stay Tailscale's. A machine without Tailscale is unchanged.
- **The listener stays where it was.** The desktop app's server keeps listening on `127.0.0.1` only; a phone reaches it from anywhere without "Use from your phone" and without anything open on the network.
- **The machine's name is public.** Its certificate puts `<machine>.<tailnet>.ts.net` in Certificate Transparency logs; the card says so before the route is added, and where to rename the machine.
- **A route Funnel made public is still answered,** as the operator published it in Tailscale; it is red in Settings and a problem in `doctor` until `j3-bots tailscale on` makes it private, and pairing and device tokens guard the bots as at any address.
- **Every device on the tailnet reaches the pairing page,** as they reach the machine's tailnet address under `lan` already. Only paired devices use the bots.
- **A route outlives J3 Bots.** Uninstalling J3 Bots does not remove it, since the server is gone by then and removing it may need root; the operating docs give the command.
- **Not yet run against a real tailnet.** The server is tested against a fake command line that answers as Tailscale's source says. How Windows and the macOS app respond to a change by a user that is not an administrator is **Assumed** until checked on those systems.
- **The Android app does not yet say why a tailnet address is not reached** (Tailscale missing on the phone, turned off, another VPN in its place); it shows its usual error.

## Rejected

- **A Tailscale node inside J3 Bots (`tsnet`).** It would add Go builds, signing and updates to the release, a second sign-in and machine for the person to manage, and state of its own to keep safe: weeks of work and a lasting cost, for what the person's own Tailscale already does.
- **Tailscale inside the Android app.** A second network stack to keep patched in the phone app, which would fight the Tailscale app for the phone's one VPN slot.
- **Making the user Tailscale's operator** so the server could add the route itself on Linux. One `sudo` line is cheaper than letting every bot reconfigure Tailscale.
- **Funnel.** It publishes the bots' pairing page on the internet; the tailnet is the point.
- **Remembering that the route should be on** and adding it again by itself. A route the person removed in Tailscale is the person's decision; J3 Bots reports where things stand and leaves the change to them.
- **Answering the tailnet name from any peer.** A device on the tailnet that reaches the listener's address directly needs no name, and a name answered from anywhere would let a page whose owner points such a name at the machine talk to the server as its own.
