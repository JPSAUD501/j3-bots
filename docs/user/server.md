# Run the server

Change how your J3 Bots server listens, restart it, and read what it logs. Run every command on the
server's machine, as the user the service runs as. For a
[user of its own](./install.md#choose-who-the-bots-run-as), that means a `sudo -iu` shell with
`XDG_RUNTIME_DIR` set.

If the desktop app runs your bots, skip to [the last section](#when-the-desktop-app-runs-the-bots).

## Change the configuration

The settings are in `~/.j3-bots/config.json`. The server writes the file once, with every default,
and never again:

```json
{
  "host": "lan",
  "port": 3737,
  "toolPort": 3739,
  "enginePort": 3738,
  "webClient": null,
  "tls": null,
  "publicOrigin": null
}
```

- **`host`**: `lan` answers on every private address of the machine, and refuses to start while the
  machine has a public one. A single address works too, but the machine must already have it when
  the service starts at boot. Addresses in `100.64.0.0/10` count as private, because Tailscale uses
  them. Some internet providers do too: if yours gives the machine one, `lan` answers there as well.
- **`port`**: where browsers and apps connect.
- **`toolPort`, `enginePort`**: used inside the machine only. Change them when another program holds
  them.
- **`tls`, `publicOrigin`**: for [HTTPS and domains](./remote-access.md).

Edit the file, check it, and restart:

```sh
j3-bots doctor
systemctl --user restart j3-bots
```

A key the server does not know, or a value it cannot use, stops it from starting. `doctor` names it.
The service ignores `J3_HOST`, `J3_PORT` and the like from your shell, so keep lasting settings in
the file.

## The service

```sh
systemctl --user status j3-bots
systemctl --user restart j3-bots
```

A restart stops what bots are doing.

Never edit `~/.config/systemd/user/j3-bots.service`: J3 Bots writes it again. Put your own additions
in a drop-in, under `~/.config/systemd/user/j3-bots.service.d/`.

**It gave up starting.** After five starts in five minutes, systemd refuses to start it, even once
the cause is fixed. Read why, fix it, then clear the limit:

```sh
journalctl --user -u j3-bots -n 100
systemctl --user reset-failed j3-bots
systemctl --user restart j3-bots
```

**It does not find a Claude Code or Codex you installed.** The service keeps the `PATH` of the shell
that installed it. From a shell that finds the program, install the service again, naming your data
folder:

```sh
J3_HOME="$HOME/.j3-bots" j3-bots service install
```

## Logs

```sh
journalctl --user -u j3-bots -f          # follow
journalctl --user -u j3-bots -n 200      # the last 200 lines
```

They say what woke, ran and failed, never the text of your messages. The same lines are in
`~/.j3-bots/logs/server.log`.

If the journal shows nothing, the machine does not keep it on disk:

```sh
sudo mkdir -p /var/log/journal
sudo systemctl restart systemd-journald
```

## When the desktop app runs the bots

There is no service and no `j3-bots` command. Closing the window leaves the bots working, and the
app in the tray. Quitting the app stops them. **Settings → This computer → Start with the system**
brings them back when you log in.

Everything is in the app's own folder:

| System | Folder |
| --- | --- |
| Linux | `~/.config/J3 Bots` |
| Windows | `%APPDATA%\J3 Bots` |

`server/home` in it holds the bots' data and `config.json`, and `server/server.log` is the log. When
the server cannot start, the app says why. If another program took its port, free that port and
press **Try again**. Do not change `port` in the file: the app expects its server where it was.
