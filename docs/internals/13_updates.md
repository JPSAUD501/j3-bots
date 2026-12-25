# Updates

How a release is packaged, how a copy knows it is genuine, and how the server, the desktop app and the
Android app move to a newer one. Cutting a release is in [Releasing](../operations/releasing.md).

## A release brings everything it runs on

The server's archive holds its own Node, pinned with its digest in the root `package.json`, and a
desktop package holds the same server for its platform. So no change to the machine's Node can break
an installed server. Only [the engine](03_engine.md) is downloaded, on the first start. Rejected:

- **One executable file**, as T3 Code ships. There are two programs, since each harness starts the
  tool bridge as a process of its own, and one plain Node beside them runs both.
- **The machine's Node.** Its upgrade would change what the service runs without J3 Bots knowing.
- **Electron's own Node** for the desktop's server. The bridge is started as `process.execPath`, which
  would open the app again, and the packaged app's `ELECTRON_RUN_AS_NODE` is turned off.
- **A container image.** It would hide the operator's environment and harness sign-ins from the bots.
- **A `current` link for the service.** The unit names one release by its real path, and only that
  release's own `service install` writes it, so a switch never leaves the service between two.

During an update, one release's command talks to the other's server. So **the admin socket's answers
only gain optional fields**. Nothing in them is removed, renamed or given a new value of a closed set.
The tests check only that a new release reads an old one's answer, not the reverse.

## What a copy trusts

One Ed25519 key signs `SHA256SUMS`, which lists every file of the release. A digest is read from the
list only after the signature verifies and the list turns out to be the wanted version's. Without that
second check, an older release, signed just as well, could be passed off as a newer one: the
AppImage's name carries no version.

The server and the apps check with [`@j3-bots/release`](../../packages/release/src/verify.ts), and
`install.sh` with OpenSSL 3. Rejected: sigstore, whose check needs the network and cannot be done in
plain shell; minisign and GPG, which add a parser or a keyring to a check Node and OpenSSL already do;
and digests alone, which whoever can change the files can change too.

**Any paired device may ask for an update**, and only to the version the server offers. An owner role
was rejected: a bot already runs as the server's user and could run `j3-bots update` itself. What
protects the server is what may be installed, not who asks.

## Channels

There are two, stable and nightly. A nightly is numbered as the patch after the newest release or
candidate, so it sorts above both. Nightly is offered stable releases too. **Nothing moves to an older
version** except a rollback, so whoever leaves nightly waits for a stable release that passes theirs.

The channel is the server's, and every app follows it. A channel per app was rejected: the versions
would drift apart, and the protocol accepts only an exact match. Before it reaches a server, an app
uses the channel it followed last.

## The server goes first

An update moves the server, waits until it reports that it is running the new version, and only then
moves the app. If the server rolls back, the app stays where it still works. Updating the app
regardless was rejected: it would leave the operator with an app that cannot talk to its server. Where
the desktop app runs the bots there is no first: its package brings the server.

Client and server may be too far apart to open the socket, which is just when one needs to update the
other. So updates are [plain HTTP routes](../../packages/contracts/src/update.ts) outside
`PROTOCOL_VERSION`, and **their shapes are frozen**. A field is added only with a decoding default,
and a value a client does not know decodes as `unknown`.

## Moving the server

One [transition](../../apps/server/src/transition/index.ts) serves both hosts, the `j3-bots` command
and the desktop app. Its rules:

- **J3 Bots' database and the engine's are copied together, with the server stopped.** They refer to
  each other, so one from before and one from after is damage. A copy made while the server runs was
  rejected for that reason.
- **The intent is written before the new release starts.** After a crash the transition is carried on
  with the snapshot it has. A second one would copy data the new release already changed.
- **The new release must answer healthy**, or the snapshot goes back by itself.
- **A rollback loses what was said since the update**, but not the bots' files, which are not in the
  snapshot. So once the update has succeeded, only the operator rolls back.

**Who drives it differs.** For `j3-bots update` it is the installed release, the one known to work
here. For the desktop it is the new app, on its first start, with the old server's files kept to go
back to. It cannot be the updater: a package manager can upgrade a deb, and a person can swap an
AppImage by hand, and neither would take the snapshot.

Both databases migrate forward only. The server refuses to start on data a newer release wrote, the
engine's included, since [the engine itself does not refuse](03_engine.md#upgrading-the-engine).

An update a client asks for **cannot run as the server's child**: it stops the service, and systemd
kills everything in the service's cgroup. It runs `j3-bots update` as a transient unit of the same user
manager, and reports through a file the restarted server reads. This needs lingering, as the service
does.

## Updating without being asked

The server updates itself after a quiet stretch in which no bot had work, and never stops work to do
it. If work begins meanwhile, the update gives up with nothing changed. A version that failed or
rolled back is not tried again by itself: it waits for the operator.

A browser tab does not reload itself after that, as it could hold an unsent draft. It keeps the old
client until it is loaded again.

## The desktop app

electron-updater downloads and installs. The app decides everything before that:

- **The app chooses the release.** The library's GitHub feed, on a pre-release channel, would not
  offer a newer stable release. Never set the library's `channel`: its setter also allows downgrades.
- **The app checks the download** with the signed list. electron-updater checks only a digest from
  the same release, and an unsigned Windows installer has no publisher to compare. The file must also
  be the kind this system installs, or a signed `install.sh` would pass.
- **The library's install on quit stays off**, since it could run before the check ends. The app has
  its own.

It restarts by itself only when the operator is away, the server it talks to is up to date, no bot of
this computer is at work, and nothing is unsaved, in the app or in a page of its browser. Installing
at launch was tried and withdrawn: it looked like a freeze.

Three kinds of install only say that a version is out. A deb needs root, which the app never asks for.
An AppImage may sit in a folder the operator cannot write to. And macOS installs updates only for a
signed app (from Electron's documentation, not tried).

**An AppImage cannot restart itself the usual way.** Electron starts the new process from the mounted
image, which goes away with the old one. So a detached shell waits for the app to exit and starts the
file ([restart.ts](../../apps/desktop/src/restart.ts)). electron-updater's own install step has
[traps too](../operations/releasing.md#what-electron-updaters-install-leaves).

## The Android app

Android takes an update only with the same application id and [the same
key](../operations/releasing.md#android-signing), so neither changes. Expo's build service and Google
Play were rejected because they would hold the key.

The app installs its update through `PackageInstaller`, and the module digests the bytes **as it
writes them** into the session, then commits only if the digest is the signed one. Handing the file to
the system's installer was rejected: the file could change after the check, and the app would never
learn how it ended.

Android refuses an APK with a lower version code, but installs one with the same code (seen on Android
16). So only the signed list tells two builds with one code apart. It is also why there is one nightly
a day at most: its code comes from the day.

## What's new

An app shows [the notes](../operations/releasing.md#the-releases-notes) of **its server's** version, so
they are true for what the operator is using. After an update nobody asked for, they wait to be opened.

Pictures and clips are loaded from `main`, not from the release: there they would join the signed
files, and inside the apps they would weigh on every download.
