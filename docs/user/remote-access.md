# Reach your bots from elsewhere

Out of the box, a server answers on your home network, and the desktop app's bots answer only on
their own computer. Choose how far they should reach:

| You want | Use | HTTPS |
| --- | --- | --- |
| A phone on the same Wi-Fi, bots on your computer | [Use from your phone](#a-phone-on-the-same-network) | No |
| Any of your devices, anywhere | [Tailscale](#from-anywhere-with-tailscale) | Yes |
| Your own certificate | [`tls`](#your-own-certificate) | Yes |
| A domain, or webhooks from the internet | [A proxy or tunnel](#a-domain-through-a-proxy-or-tunnel) | Yes |

**Without HTTPS, anyone on the network can read what your devices send**, the device's own access
included. Use it at home, not on café or hotel Wi-Fi. Browsers also need HTTPS to dictate, to notify
you and to install J3 Bots as an app.

Only a device you paired can use your bots. But a bot can do a lot on its machine, so publish the
server only as far as you need.

## A phone on the same network

When the desktop app runs your bots, turn on **Settings → Devices → Use from your phone**, then scan
the code. It works while the computer is awake and both are on the same network.

If the phone does not connect, look at the computer's firewall:

- **Windows** asks about **Node.js JavaScript Runtime**, which is J3 Bots. Choose **Allow**.
- **Linux with ufw** drops it without asking: `sudo ufw allow 3747/tcp`. Settings shows the command
  with your port.
- **Linux with firewalld**: `sudo firewall-cmd --zone=home --add-port=3747/tcp`, with the zone of
  your network. Add `--permanent` to keep it.

## From anywhere, with Tailscale

Tailscale joins your own devices in a private network. Nothing opens to the internet. So far J3 Bots
has been tested only with a stand-in for Tailscale, not on a real network.

You need Tailscale 1.104.4 or later where the bots live, Tailscale on your phone with the same
account, and **MagicDNS** and **HTTPS certificates** turned on once in
[Tailscale's DNS settings](https://login.tailscale.com/admin/dns). The machine's Tailscale name goes
into public certificate records, so rename it there first if it says too much.

**In the desktop app**, open **Settings → Devices → Use your bots from anywhere** and follow its
steps.

**On a server:**

```sh
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up       # prints a sign-in link: open it on any device
j3-bots tailscale on
j3-bots pair
```

`j3-bots tailscale status` says what is missing, and `j3-bots tailscale off` takes it down. If J3
Bots says the address is public, Tailscale's Funnel is on: press **Make it private**, or run
`j3-bots tailscale on` again.

It needs a server without `tls`, with `host` left at `lan`.

## Your own certificate

Put the certificate and its key in the data folder, name them in `~/.j3-bots/config.json`, and
restart the [service](./server.md):

```json
{
  "host": "lan",
  "tls": { "cert": "tls/bots.crt", "key": "tls/bots.key" }
}
```

`j3-bots pair` then prints the names on the certificate. To listen on a public address, set `host`
to it: the server does that only with a certificate.

## A domain, through a proxy or tunnel

Leave `host` at `lan` and `tls` at `null`. Say what the domain is, then restart the service:

```json
{
  "publicOrigin": "https://bots.example.com"
}
```

Write it in lower case, with no `/` at the end. Without it, every page through the domain answers
`403`.

Point the proxy at the server's port and have it keep the `Host` it received. For a platform that
only publishes containers, such as Coolify, create a Docker Compose app from this repository with
[`deploy/container-proxy/compose.yaml`](../../deploy/container-proxy/compose.yaml), on the machine
that runs J3 Bots. Give its `proxy` service your domain on port 8080, and set `J3_PORT` if your
server does not use 3737.

If the platform answers `502` and the container stays unhealthy, the machine's firewall is dropping
it. With ufw:

```sh
sudo ufw allow from 172.16.0.0/12 to any port 3737 proto tcp
```

Your pairing page is now on the internet. If the platform can ask for a sign-in first, use it:

- Sign in on the phone before you scan a pairing code. Otherwise the code travels to the sign-in
  page's address.
- Leave `/hooks/` outside the sign-in, or [webhooks](./routines.md#webhooks) stop arriving.

## If it does not connect

| What you see | What to do |
| --- | --- |
| `403` | Open the address `j3-bots pair` prints, not a name such as `machine.local`. For a domain, set `publicOrigin`. `j3-bots doctor` lists the names it refused. |
| Pairing is locked, and you typed no wrong code | Someone else reaches the server. Close it to them, then `j3-bots pair --unlock`. |
| Nothing at all | Check that the machine is awake and its firewall lets the port in, then run `j3-bots doctor`. |
