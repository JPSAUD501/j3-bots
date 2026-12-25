# Install J3 Bots

First decide where your bots live.

| | On your own computer | On a server |
| --- | --- | --- |
| What it takes | The desktop app, nothing else | A Linux machine that stays on |
| Systems | Linux x64, Windows x64 | Linux x64 or arm64 with systemd, a 64-bit Raspberry Pi 4 included |
| Your bots work | While the computer is awake and the app is open | Always |

A Mac cannot run the bots. Its desktop app connects to a server.

## On your own computer

Install the desktop app from the
[latest release](https://github.com/JPSAUD501/j3-bots/releases/latest). It isn't signed yet, so your
system warns the first time you open it. On its first screen, choose **Use this computer**, then
sign in with your Claude or ChatGPT account.

That is all. The rest of this page is for a server. You can
[move the bots to one](./backup-and-moving.md#move-to-another-server) later.

## What a server needs

- About 3 GB of free disk, and 1.5 GB of free memory while a bot works.
- `sh`, `tar`, `curl` or `wget`, `sha256sum` or `shasum`, and OpenSSL 3 or newer. Debian 12, Ubuntu
  22.04 and Raspberry Pi OS bookworm have them.
- Someone who can use `sudo` once. The installer itself refuses to run as root.

A container, or WSL without systemd, can only take the command (`--no-service`, below). Whether bots
run there has not been checked.

## Choose who the bots run as

**A bot with full access can do anything its user can do**: read every file, use the SSH keys, run
`sudo`. On a machine that holds keys to other machines, or data you care about, give J3 Bots a user
of its own, with no SSH keys and in no group that can become root, such as `sudo` or `docker`:

```sh
sudo useradd --create-home --shell /bin/bash j3bots
sudo loginctl enable-linger j3bots
sudo -iu j3bots
export XDG_RUNTIME_DIR="/run/user/$(id -u)"
```

Do everything below from that shell. Come back to it with the last two lines: without
`XDG_RUNTIME_DIR`, commands such as `j3-bots update` cannot find the service.

To use your own user instead, run this once, so the bots keep working after you log out and start
with the machine:

```sh
sudo loginctl enable-linger "$(id -un)"
```

## Install the server

```sh
curl -fsSL https://github.com/JPSAUD501/j3-bots/releases/latest/download/install.sh | sh
```

It checks the release's signature, installs the `j3-bots` command in `~/.local/bin`, checks the
machine and starts the service. If your shell does not find `j3-bots`, log in again, or run
`~/.local/bin/j3-bots`.

To install one version, a pre-release included, use the script of that release and name it:

```sh
curl -fsSL https://github.com/JPSAUD501/j3-bots/releases/download/v0.1.0-rc.1/install.sh | sh -s -- --version 0.1.0-rc.1
```

To install the command alone, end the first line with `| sh -s -- --no-service` instead of `| sh`,
then start the server yourself with `j3-bots serve`. Running the installer again with the same
version repairs the command and the service.

### When it refuses `lan`

The server listens on your private network by default. On a machine with a public IPv4 address it
refuses to, and writes no configuration. Write it yourself, with one private address of the machine
(`ip -4 addr` lists them), then install the service:

```sh
mkdir -m 700 ~/.j3-bots
cat > ~/.j3-bots/config.json <<'EOF'
{
  "host": "192.168.1.40"
}
EOF
j3-bots doctor
j3-bots service install
```

## Connect your AI

Bots run on Claude Code and Codex, which J3 Bots downloads by itself if the machine has neither.
They use your plan, so their work counts toward its limits. Sign in to one or both on the server:

```sh
j3-bots provider login claude-code
j3-bots provider login codex --device-auth
```

`--device-auth` shows a code to enter in a browser on any device, which is what you need over SSH.
Your own Claude Code and Codex, and their sign-ins, are left alone.

If you already run an endpoint in front of your subscriptions, one that speaks Anthropic's Messages
API and OpenAI's Responses API, connect that instead. It asks for the key without showing it:

```sh
j3-bots provider connect --base-url http://127.0.0.1:8317
```

The address has no `/v1`, and must be `https` unless it is this machine. A connected endpoint is
used instead of the sign-ins, and no command removes it yet.

When the harness is not found, or a sign-in does not take, see
[Connect the providers](../operations/install.md#connect-the-providers).

## Pair a device

```sh
j3-bots pair
```

Open one of the addresses it prints and enter the code, or scan the QR code with your phone. A code
works once, for five minutes. After five wrong codes in fifteen minutes, nobody can pair for fifteen
minutes; `j3-bots pair --unlock` lifts that.

These addresses work on your own network. For anywhere else, see
[remote access](./remote-access.md).

## Meet your first bot

The app asks for a name and a look. The bot then writes first and asks what you want it for. More
bots come from **New bot or room**, over the list, or from asking your primary bot to make one.

## On a Raspberry Pi

- `doctor` may say the memory limit does not apply. Add `cgroup_enable=memory` at the end of the
  single line in `/boot/firmware/cmdline.txt`, then reboot.
- A Raspberry Pi 5 has not been tried.

## Remove J3 Bots

```sh
j3-bots uninstall                 # keeps your bots' data in ~/.j3-bots
j3-bots uninstall --delete-data   # deletes it too, after asking
```

If you turned [Tailscale](./remote-access.md#from-anywhere-with-tailscale) on, run
`j3-bots tailscale off` first: uninstalling leaves its route. If you made a user for J3 Bots, remove
it from your own account. Its files go with it:

```sh
sudo loginctl disable-linger j3bots
sudo systemctl stop "user@$(id -u j3bots).service"
sudo userdel -r j3bots
```
