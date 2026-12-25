# Reaching J3 Bots from elsewhere

Out of the box, the server answers plain HTTP on the machine's private addresses: your home network, and Tailscale if the machine is on a tailnet. That is enough for a browser on the same network. This guide covers HTTPS, Tailscale, a domain served through a proxy, webhooks, and what each choice exposes. Configuration changes are made in `~/.j3-bots/config.json`, followed by `systemctl --user restart j3-bots` ([Configuration](operating.md#configuration)).

## Who can reach it

Bots run with full access to the user that runs J3 Bots. Whoever can open the server's address can open its pairing page. A pairing code is made only on the machine, by `j3-bots pair`, and works once, for five minutes, so reaching the page is not enough to pair. But wrong codes from anyone count towards the lock: after five in fifteen minutes, pairing is locked for everyone for fifteen minutes ([Pair a device](install.md#pair-a-device)). `j3-bots pair --unlock` lifts it at once. Wrong codes you did not type mean someone else reaches the server; the lasting answer is to stop exposing pairing to them, the `/pair` page and `POST /api/pair` alike, with a [sign-in gate](#a-sign-in-gate) or by not publishing the server at all.

Every other request needs a paired device's token, which the server checks itself. Webhooks are the exception: their address is their credential ([Webhooks](#webhooks)).

Over plain HTTP, open the server at an address or at `localhost`, as `j3-bots pair` prints it: the server answers `403` to a request for any other name, such as `http://<machine>.local:3737`, except the one in [`publicOrigin`](#publicorigin). The browser then shows one line saying which addresses the server answers, and the server's log names the refused name, in the line's `refusedName`, beside the `publicOrigin` name in `publicName` (both of which a [diagnostics zip](operating.md#diagnostics) leaves out),, and what would serve it: behind a proxy or tunnel that serves it at that name, set `publicOrigin`. `j3-bots doctor` warns under **Refused names** with the names the running server refused since it started, the first 16, and the same fix. A device that sent other names first, such as a scanner on the network, can fill those 16, as it fills the log's, so the proxy's name may be missing; restart the server and load a page through the proxy to see it. A web page on a name its owner points at your machine's address could otherwise talk to the server as if it were its own page ([Security](../architecture/security.md#j3-bots-own-surface)). Web pages cannot lock pairing either: only a JSON request counts as an attempt, and a page cannot send one to another origin.

The ways below, from least to most exposed:

| Way | Who reaches it | HTTPS |
| --- | --- | --- |
| The defaults (`"host": "lan"`) | Your local network | No: browsers do not install the app |
| [The desktop app, "Use from your phone"](#from-the-desktop-app) | Your local network, while it is on | No |
| [Tailscale](#tailscale) | Your tailnet | Yes, through `tailscale serve` |
| [Your own certificate](#https-with-your-own-certificate) | Whoever reaches the address you serve | Yes |
| [A proxy or a tunnel](#through-a-proxy-or-a-tunnel) | The internet, unless the platform gates it | Yes, at the platform |

## From the desktop app

The desktop app's own server, when the bots live on that computer, listens on `127.0.0.1` only: nothing but that computer reaches it. To use the bots from a phone on the same network, turn on Settings → Devices → "Use from your phone". The app starts its server again on `lan`, as above, and shows the address phones reach it at; "Pair a phone" then shows a QR code for the phone's camera, and the address and code typed out. Turning it off starts the server on `127.0.0.1` again; the phones stay paired and reconnect, without pairing, when it is back on. A phone can scan the QR code with its camera, which opens the server's web client in its browser, or with the Android app's scanner.

- **Only on a network you trust.** It is plain HTTP, so anyone on that network can read what the phone and the computer send each other, the device's token included. Use it at home, not on café or hotel Wi-Fi. On a network that gives the computer a public address, the app keeps the server on `127.0.0.1` and says why.
- **Only on the same network.** The phone reaches the computer only while both are on it. Away from it, use Settings → Devices → Use your bots from anywhere, through [Tailscale](#tailscale), which needs no "Use from your phone" and nothing open on the network.
- **Only while the computer is awake.** The bots run in the app: a computer that sleeps or shuts down stops them.

The system's firewall may stand between the phone and the server:

| System | What to do |
| --- | --- |
| Windows | The first time the server listens on the network, Windows Defender Firewall asks "Do you want to allow public and private networks to access this app?" about "Node.js JavaScript Runtime", publisher Node.js: that is the app's server, the `node.exe` in `%APPDATA%\J3 Bots\server-runtime\current\node`. Choose Allow. Windows blocks it from the moment it asks, and the phone connects only after Allow. (**Verified** on Windows 11 x64 in English, the packaged app, a network Windows counts as private: while the prompt was open, Windows had added inbound Block rules for that `node.exe` on the Private profile; Allow turned them into Allow rules for the Private profile only, and another machine on the network then paired.) A network Windows counts as public may keep the phone out: set it to private in its properties (**Assumed**). |
| macOS | The firewall, when it is on, may ask whether the app may accept incoming connections. Allow it. (**Assumed**: local mode does not run on a Mac yet.) |
| Linux with ufw | ufw drops the phone's connections without asking. Allow the server's port, which Settings shows in the command it gives: `sudo ufw allow 3747/tcp` for the first port the app picks. `sudo ufw delete allow 3747/tcp` removes the rule. |
| Linux with firewalld | Allow the port in the zone of your network, such as `sudo firewall-cmd --zone=home --add-port=3747/tcp` (add `--permanent` to keep it). |

## HTTPS with your own certificate

A browser treats a plain-HTTP address other than `localhost` as insecure, and on such an address it does not install J3 Bots as an app (a PWA). To serve HTTPS, put a certificate and its key in `tls`:

```json
{
  "host": "lan",
  "tls": { "cert": "tls/bots.crt", "key": "tls/bots.key" }
}
```

Paths are relative to the data directory. With TLS, `host` may be any address, a public one included; `lan` still serves private addresses only. `doctor` checks that the certificate and key load as a pair. Over HTTPS, `j3-bots pair` prints the names on the certificate, such as `https://bots.example.com:3737`, and no bare addresses, which the browser would not accept. A wildcard name names no one host, so it is not printed; for a certificate with only wildcards, open a name it covers.

## Tailscale

Tailscale is a private network of your own devices, a tailnet, free for personal use. Through it a phone reaches your bots wherever it is, over HTTPS, and nothing opens to the internet. J3 Bots puts the server behind the machine's own Tailscale with `tailscale serve`: Tailscale answers HTTPS at `https://<machine>.<tailnet>.ts.net` and passes each request on to the server at `127.0.0.1` ([decision 0117](../decisions/0117-reach-from-anywhere-through-tailscale-serve.md)). J3 Bots adds that one route and removes it. It never changes a route it did not add, and never turns on Funnel, which would publish the route on the internet.

It needs:

- **Tailscale 1.104.4 or later** on the machine the bots run on, signed in. Earlier releases have known security problems (Tailscale's bulletins TS-2026-014 to TS-2026-017, **Read** in Tailscale's security bulletins).
- **MagicDNS and HTTPS certificates** turned on for the tailnet, once, on the [DNS page](https://login.tailscale.com/admin/dns) of Tailscale's admin console.
- **A server on plain HTTP** that listens on `127.0.0.1` or on every address, as the desktop app's own server and the default `lan` do. A server that serves HTTPS itself (`tls`), or listens on one other address, cannot have Tailscale in front of it.
- **On the phone**, Tailscale, signed in to the same tailnet.

The machine's tailnet name goes into public Certificate Transparency logs when it gets its certificate, as every HTTPS name does. If the name says more than you would like, rename the machine in Tailscale first.

**From the desktop app**, Settings → Devices → Use your bots from anywhere walks through it in four steps: Get Tailscale, Sign in, Connect, Pair. Each step says what is missing, with the one thing to do, and J3 Bots checks again when you come back to the window. Connect adds the route. Where only an administrator may change what Tailscale serves, as on Linux, it shows the one command to run in a terminal instead, and carries on by itself once Tailscale has the route. Pair a phone then shows a QR code of the tailnet address. The card shows the same for a server the app or a browser is paired with, as the server's own state.

**On a server**, as on a Raspberry Pi:

```sh
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up       # prints a sign-in link: open it on any device
j3-bots tailscale on
j3-bots pair
```

`j3-bots tailscale on` checks each step and adds the route, or prints the command for the step that needs root, such as `sudo tailscale serve --bg --https=443 http://127.0.0.1:3737`, and waits for Tailscale to have it (Ctrl+C stops waiting). `j3-bots tailscale status` says where it stands, with the fix for what is missing, and `j3-bots tailscale off` removes the route. `j3-bots pair` then lists the tailnet address first, after `publicOrigin` when one is set, and its QR code carries it. `install.sh` ends with a hint when it finds Tailscale on the machine.

| System | Tailscale | Changing what it serves |
| --- | --- | --- |
| Linux | `curl -fsSL https://tailscale.com/install.sh \| sh`, then `sudo tailscale up` | Needs root, unless the user is Tailscale's operator. J3 Bots tries as its own user, then prints the `sudo tailscale serve …` line. It never sets `--operator`, which would let every process of the user, the bots included, change Tailscale. |
| macOS | The app from [tailscale.com/download/mac](https://tailscale.com/download/mac) or the App Store. J3 Bots finds its command line on `PATH`, in the app (`/Applications/Tailscale.app/Contents/MacOS/Tailscale`) or where the standalone app installs it (`/usr/local/bin/tailscale`) (**Read** in Tailscale's CLI reference). | As the signed-in user (**Assumed**). |
| Windows | The installer from [tailscale.com/download/windows](https://tailscale.com/download/windows). J3 Bots finds `tailscale` on `PATH` or in `C:\Program Files\Tailscale` (**Assumed**). | Where Tailscale refuses, J3 Bots shows the command for a terminal opened as administrator (**Assumed**). |

None of this has run against a real tailnet yet: the server is tested against a fake `tailscale` command that answers as Tailscale's source says it does (**Read** in Tailscale's source at 14779136). Tailscale keeps a route made with `serve --bg` across restarts (**Assumed**).

- **Ports.** The route takes Tailscale's HTTPS port, 443, for the machine's name, or 8443 when something else holds 443. When both serve something else, J3 Bots leaves them alone and says so; `tailscale serve status` shows what holds them.
- **Who reaches it.** Devices on your tailnet, and anyone you share the machine with in Tailscale, can open the address; only paired devices use your bots. Pairing and device tokens work as at any other address. The server answers the tailnet name only for requests Tailscale passes on from the machine itself ([Security](../architecture/security.md#j3-bots-own-surface)).
- **Funnel.** A route Funnel made public is reported: Settings shows it in red with Make it private, and `j3-bots doctor` counts it as a problem. Turning the route on again makes it private.
- **Webhooks** never take the tailnet address, which only the tailnet reaches ([Webhooks](#webhooks)).
- **Removing it.** Turn off, or `j3-bots tailscale off`, removes the route. Uninstalling J3 Bots does not: run `tailscale serve --https=443 off` (or `8443`) yourself.

The machine's tailnet address in 100.64.0.0/10 counts as private, so `lan` also serves it over plain HTTP, and `j3-bots pair --address http://100.101.102.103:3737` puts it in the QR code. Through `tailscale serve`, the browser gets the HTTPS it needs to install J3 Bots as an app.

## Through a proxy or a tunnel

Some platforms publish only containers, behind a proxy of their own that holds the certificate: Coolify, for one, or a tunnel that does the same. For them, [`deploy/container-proxy/compose.yaml`](../../deploy/container-proxy/compose.yaml) runs a small Caddy container that forwards HTTP and WebSocket traffic, unchanged, to the server on the host. The server keeps running as its systemd user service.

1. Leave `host` at `"lan"` and `tls` at `null`. The container reaches the server at `host.docker.internal`, which Docker points at the host's address on its bridge network. That address is private, so `lan` serves it.
2. Set [`publicOrigin`](#publicorigin) to your domain, such as `"https://bots.example.com"`, and restart the service. The container forwards the `Host` the platform's proxy received, your domain, and over plain HTTP the server answers only an address or that name, so without `publicOrigin` every request through the domain gets `403`. The container's own health check asks at `127.0.0.1`, an address, and is answered either way (**Verified** with Caddy 2.10.2, which passes the client's `Host` on unchanged). Coolify's proxy, Traefik, passes the client's `Host` on too unless a route sets `passHostHeader` to false, and Coolify sets no such thing (**Read**: Traefik's documentation, where `passHostHeader` defaults to true, and Coolify's source; not yet checked on a running Coolify). If every page through the domain still gets `403` with `publicOrigin` set, `doctor` names the name the server was asked for.
3. On the platform, create a Docker Compose app from this repository, with `deploy/container-proxy/compose.yaml`, on the machine that runs J3 Bots. Give its `proxy` service your domain on port 8080. If the server listens on a port other than 3737, set `J3_PORT` to it.
4. Deploy. The container counts as healthy while the server answers, so the platform routes to it only then.

A firewall on the host that drops incoming connections by default, such as ufw, drops the container's too: the container then stays unhealthy, and the platform answers 502. Let Docker's networks reach the server's port, for instance with `sudo ufw allow from 172.16.0.0/12 to any port 3737 proto tcp`, which covers the range Docker gives its bridge networks first by default (**Verified** on Ubuntu 24.04 with ufw active: unhealthy without the rule, healthy with it).

On a new device, open your domain and pair as usual. The server authenticates every request itself, with the device's token, and sets no cookies, so the proxy needs no settings for cookies, origins or WebSockets.

The container keeps no access log, and leaves the whole request, its path and headers, out of every line it does log. The platform's own proxy in front of it may log request paths, which matters for [webhooks](#webhooks).

## publicOrigin

When other machines reach the server at an address it does not listen on, such as a domain a proxy or a tunnel serves, tell it:

```json
{
  "publicOrigin": "https://bots.example.com"
}
```

It must be an `https` origin: no path, not even a trailing `/`, in lower case, without a default port. Then:

- a webhook routine's address names it, so the services that call it can reach it;
- `j3-bots pair` lists it first, and its QR code carries it. Settings → Devices, opened at the domain, puts the domain in its QR code too;
- over plain HTTP, the server answers requests for its name, which a proxy that keeps the client's `Host` forwards. Any other name gets `403`.

It changes nothing about where the server listens.

## Webhooks

A routine can run when a webhook is called. Ask a bot for one: the bot creates the routine and is given its address, `<origin>/hooks/<routine id>/<secret>`, which it passes on to you or to the system that will call it. The apps show a webhook routine and its runs, but not its address yet.

- **The origin.** With [`publicOrigin`](#publicorigin) set, the address names it. Without it, the address names the first address `j3-bots pair` would offer, which behind a proxy is a private address the caller cannot reach. Set `publicOrigin` before you create webhook routines. An address given before names the private origin; its path, with the secret, stays valid, so put your domain in front of it.
- **The secret is in the path.** Whatever logs request paths can keep it. The server leaves it out of its own log, and so does the container proxy. The platform's proxy in front of the container may not: Coolify's, for one, can keep access logs with paths, depending on its settings. Check them if you use webhooks.
- **A leaked address.** Change the routine to a schedule and back to a webhook, which gives it a new secret and so a new address.
- **What a caller can do.** Start the routine's run, with up to 64 KiB of UTF-8 text in the body, which reaches the bot as data, never as instructions. At most ten runs a minute per routine. A wrong secret and an unknown routine get the same `404`, and the server reads no body for them.

The full behavior is in [Server: webhooks](../architecture/server.md#webhooks).

## A sign-in gate

A proxy that asks for a sign-in first, such as a single sign-on gate on the platform, works in front of the server, and adds a lock on the pairing page that does not depend on J3 Bots' own code. Use one if your platform has it. The web client sends credentials when it asks for its manifest, so the browser still offers to install it.

Behind such a gate, sign in on the phone before you scan a pairing QR code, or type the code instead. A phone that is not signed in is sent to the identity provider's page, and the browser carries the link's fragment, which holds the pairing code, along with that redirect to the provider's address (**Verified** in Chromium with a cross-origin redirect).

A gate in front of webhooks stops their callers too, unless the platform lets you leave `/hooks/` outside it.
