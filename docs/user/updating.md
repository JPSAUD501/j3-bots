# Update and roll back

J3 Bots updates itself. The server waits until no bot has worked for ten minutes, keeps a copy of
its databases, and moves to the new release. The apps follow it. If the new release does not come
up, the server puts the old one back, and the apps say why.

On a Mac, or when you installed the Debian package, the desktop app only tells you that a version is
out. Download it and install it yourself.

## Choose how updates come

All of it is in **Settings → About**.

- **Update the server automatically** covers the server, from any device. When it is off, the apps
  ask you instead: **Update now**, or **Later** for a day.
- **Update automatically** covers the app you are in.
- **Update channel** is **Stable** or **Nightly**, for the server and every app together. Nightly
  gets each day's changes before they are released, and can break. Going back to Stable does not
  take you back a version: you stay where you are until a newer stable release comes out.

When the desktop app runs your bots, updating the app updates them.

If an app says the server cannot update itself, it shows the command to run. Most often lingering is
off: `sudo loginctl enable-linger "$(id -un)"`, once.

## Update by hand

On the server's machine:

```sh
j3-bots update                    # to the latest release
j3-bots update --version 0.2.0    # to this one, a pre-release included
```

It asks before it stops a bot that is working. It carries on if your connection drops. To update a
source checkout, see [Development](../operations/development.md#running-j3-bots-itself-from-it).

## Go back to the version before

```sh
j3-bots update --rollback
```

It says when the copy was taken and asks before it does anything.

**You lose what happened since that update**: conversations, rooms, routines, connectors, settings
and paired devices go back to that moment. These stay as they are now: the bots' files and memory,
your secrets, the browser's sign-ins and the AI accounts' sign-ins. If you ran
`j3-bots provider connect` since the update, run it again. If a card asks again for a secret you
already saved, decline it.

This is the only way back. An older release started by hand refuses the newer data.

## When a rollback does not finish

A power cut can leave one half done. No server starts until it ends. `j3-bots doctor` says so, and
the same command finishes it:

```sh
j3-bots update --rollback
```

If it fails every time, a file of the copy may be lost, as on a failing SD card. Give the rollback
up and go on with the newer release and the data as it is:

```sh
j3-bots update --rollback --abandon
```

## Good to know

- Coming from before 0.9 with a vault that had a master password: update to 0.12 first, type the
  password where it asks, then update again. A newer release does not start on a vault that was
  never opened, and its log says so.
- The two newest copies are kept, in `~/.j3-bots/backups/`. Leave that folder on the same disk as
  `~/.j3-bots`, never as a link to a USB drive: updates and rollbacks refuse to run otherwise.
- They undo an update. They are not a backup: they leave out the bots' files and your secrets, and
  they are on the same disk. See [Back up](./backup-and-moving.md).
- What an update started from an app or by itself printed is in
  `journalctl --user -u 'j3-bots-update-*'`.
