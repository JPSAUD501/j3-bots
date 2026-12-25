# When something fails

Find out what is wrong with your J3 Bots server, and send enough for someone to help you.

## Run doctor

On the server's machine, as the user the service runs as:

```sh
j3-bots doctor
```

It checks the machine, the service, your AI accounts and how the server is reached. It changes
nothing, and is safe while your bots work.

| Mark | Meaning |
| --- | --- |
| `✓` | Fine. |
| `!` | It runs, but something is missing or not ready. |
| `✗` | A problem to fix. |
| `-` | Not checked, or not used. |

Under a warning or a problem it gives the fix. Fix every `✗`, the first one first. Right after a
restart or an update, it may say that Claude Code or Codex is still being checked. Run it again in
half a minute.

If the desktop app runs your bots, there is no `doctor`. The app says what failed, with **See
details**.

## Common problems

| What you see | What to do |
| --- | --- |
| The server does not start | `journalctl --user -u j3-bots -n 100` says why. See [the service](./server.md#the-service). |
| `systemctl --user` finds nothing | You are in a shell without the user's session. See [Choose who the bots run as](./install.md#choose-who-the-bots-run-as). |
| The bots stop when you log out | `sudo loginctl enable-linger "$(id -un)"`, once. |
| A bot says its AI is signed out | [Sign in again](./install.md#connect-your-ai). |
| A bot stopped at a usage limit | It is your plan's limit, and the bot says when it resets. **Settings → Usage** shows what used it. |
| A device cannot connect | See [remote access](./remote-access.md#if-it-does-not-connect). |
| Bots cannot browse on the server | `j3-bots doctor`, under **Browser**. See [the browser](./browser.md#where-the-pages-open). |

## Send a diagnostics file

Open **Settings → About** and, under **Privacy**, press **Download diagnostics**. If no app opens,
run this on the server:

```sh
j3-bots diagnostics --out support.zip
```

It holds the logs of the last seven days, what failed, versions, settings and counts. It holds no
messages, no names of your bots and no passwords. A `README.md` inside says what each file is: read
it before you send.

**J3 Bots never sends this file.** You do. Open an
[issue](https://github.com/JPSAUD501/j3-bots/issues) that says what you did, what you expected and
what happened. Issues are public, so attach the file only if you are fine with anyone reading it.
For a security problem, follow [SECURITY.md](../../SECURITY.md) instead.

## Usage data

Your server sends anonymous usage data and errors, never anything you wrote or named.
[Usage data](../product/usage-data.md) lists all of it, and **See what is sent** in the app shows
the latest.

To turn it off for the server and every app, use **Settings → About → Share anonymous usage data**.
To keep it off from the machine itself, whatever the switch says:

```sh
mkdir -p ~/.config/systemd/user/j3-bots.service.d
printf '[Service]\nEnvironment=DO_NOT_TRACK=1\n' > ~/.config/systemd/user/j3-bots.service.d/usage-data.conf
systemctl --user daemon-reload
systemctl --user restart j3-bots
```
