# Back up, restore and move

Keep a copy of your bots, bring it back, or move them to another machine.

- **A backup** restores on the same machine or a replacement, at the same path.
- **An export** moves your bots to any other server.

If the desktop app runs your bots, use [Move to another server](#move-to-another-server). The backup
commands below are for a server.

## Back up

Everything is in `~/.j3-bots`. Stop the service while you copy it, so its parts match:

```sh
systemctl --user stop j3-bots
(umask 077 && tar -C ~/.j3-bots --exclude=./engine/j3/runtime --exclude=./engine/tools \
  --exclude=./browser/chrome --exclude=./browser/moving --exclude=./engine/userdata/server-browser --exclude=./admin.sock --exclude=./vault/key \
  --exclude='./vault/.*' \
  -czf ~/j3-bots-$(date +%F).tar.gz . && cp ~/.j3-bots/vault/key ~/j3-bots-key-$(date +%F))
systemctl --user start j3-bots
```

This makes two files:

- **The archive** holds everything but one key. Keep it where only you can read it: whoever has it
  can read your conversations and the bots' files, and use your AI account.
- **The key** opens your secrets and the browser's sign-ins. Keep it apart from the archive, on
  another disk or in a password manager. Neither file opens your secrets without the other, and if
  you lose the key you lose them.

What the command leaves out is downloaded again when it is needed, or is not safe to copy. To make
the archive smaller, add `--exclude=./harnesses` (Claude Code and Codex, also downloaded again) and
`--exclude=./backups` (the copies that [updates](./updating.md) keep).

## Restore

Install the same version the backup came from, or a newer one. The folder must be at the same path
as before, so use the same user name.

```sh
systemctl --user stop j3-bots
mv ~/.j3-bots ~/.j3-bots.before-restore
mkdir -m 700 ~/.j3-bots && tar -C ~/.j3-bots -xzf ~/j3-bots-<date>.tar.gz
install -m 600 ~/j3-bots-key-<date> ~/.j3-bots/vault/key
systemctl --user start j3-bots
j3-bots doctor
```

Once your conversations are back and `doctor` finds no problem, delete `~/.j3-bots.before-restore`.

## Move to another server

### 1. Export the bots

**From the desktop app:** **Settings → Where your bots live → Move to another server**. It asks for
a passphrase and where to save the file, then stops the bots on this computer.

**From a server:**

```sh
systemctl --user stop j3-bots
j3-bots export --output ~/j3-bots-export.tar.gz
```

The passphrase protects your secrets in the file. **It cannot be recovered**: without it, those
secrets are lost. The rest of the file is not protected by it, so copy it over a private channel,
such as `scp`. The export says what it left out. Read that before you delete anything.

### 2. Import them

On the new machine, [install J3 Bots](./install.md), then:

```sh
systemctl --user stop j3-bots
j3-bots import ~/j3-bots-export.tar.gz
systemctl --user start j3-bots
```

It refuses a server that already has bots or secrets. `--replace` deletes what is there and puts the
export in its place. If the import is cut short, the server does not start until you run the same
command with the same file again.

### 3. Set up what stayed behind

Bots, conversations, memory, skills, files, routines, rooms, connectors and secrets move. These do
not:

- **Devices**: pair each one again with `j3-bots pair`.
- **AI accounts**: [sign in](./install.md#connect-your-ai) again.
- **Site sign-ins** in the browser: sign in again.
- **Webhooks**: each has a new address. Give it to whatever calls it.
- **Telegram**: turn it off on the old server, or keep that server stopped, then
  [set it up](./telegram.md) again. Two servers cannot read the same Telegram bot.
- **`config.json`**: the new server keeps its own.

### 4. Retire the old place

The old machine still has everything. Do not start both: each copy of a bot would go on alone. Keep
the export until the new server works. Then run `j3-bots uninstall --delete-data` on the old server,
or press **Delete the data on this computer** in the desktop app.

## If you lost the key to your secrets

**Settings → Passwords and secrets** says your secrets can't be opened: their key is missing. If you
have the key in a backup, stop the service, put it at `~/.j3-bots/vault/key` with the `install` line
above, and start the service again.

Without it, start over with none:

```sh
systemctl --user stop j3-bots
mv ~/.j3-bots/vault ~/j3-bots-vault.lost-$(date +%F)
systemctl --user start j3-bots
```

Add each login again. Connectors lost their sign-ins too: disconnect each one and ask a bot to add
it again. Keep the moved folder if the key might still turn up.
