# 0121: A desktop update waits for the operator's restart, and the apps follow their server's channel

**Status:** Accepted for 0.18. Replaces, for the desktop app, [0041](0041-the-apps-update-themselves-when-they-start.md)'s install at launch, and amends [0034](0034-the-desktop-app-installs-only-a-signed-download.md) and [0035](0035-the-android-app-installs-its-update-through-a-session.md) on whose channel an app follows.

## Context

Since 0041, a desktop app that installs its own updates (an AppImage, a Windows install) held its window when the check it makes as it opens found a newer version within five seconds. The page showed only "Updating to version {version}" with the download's progress, and the app downloaded the version, checked it against the signed checksums, and restarted into it with no click. On Windows the restart runs the installer silently before the new version opens. So from the operator's side the app could not be used from the moment it opened until the download, the check, the install and the second start were all over, up to five minutes of download alone on a slow connection. The owner reported it as the app freezing while it updates on Windows, and asked for an update that never freezes the app and lets the operator keep working until they choose to restart.

The first suspect was work that blocks Electron's main process, and every window with it: a synchronous hash of a large installer, a file read whole into memory, a synchronous spawn. None runs while the app is in use. electron-updater streams the download to disk through Electron's network stack, hashing its SHA-512 as it arrives, and the app hashes the file's SHA-256 as a stream (`sha256File`). **Verified** on Linux, in Electron 44.10.1's main process: while electron-updater 6.8.9's `ElectronHttpExecutor` downloaded a 250 MB file from a local server with its SHA-512, and while a read stream hashed its SHA-256, a 10 ms timer never ran more than 5 ms late. What runs synchronously (an AppImage's move into place, the Windows installer's launch) runs as the app quits or restarts, with no window to hold. On Windows this is **Assumed** from the same code: there is no Windows machine to measure on. What froze the app was the launch hold itself.

Separately, Settings on the Android app offered two channels, Stable or Nightly for the server and Stable or Nightly for the app, and the desktop app kept one of its own beside the server's. An app on Nightly with its server on Stable is offered builds its server will not run for weeks, and the update prompt, which updates the server first and the app after it ([0051](0051-an-update-asks-in-front-and-goes-server-first.md)), then has no server version to bring the app to. The owner asked for one channel that governs both.

## Decision

**A version the desktop app finds, by any check, downloads and is checked in the background while the app stays fully usable, and installs only when the operator restarts into it, or as the app quits. The server and every app paired with it update on one channel, the server's, which each app follows.**

- **Never a hold, never a restart by itself.** The check at launch is like any other: what it finds downloads in the background, and Settings shows how far it has come, then that it is ready. The update prompt offers it, and "Update now" restarts into it after the server's update; "Restart to update" in Settings does so too. With "Update automatically" on, the version installs as the app quits for good. Nothing else of 0041 changes: nothing installs that did not match the signed checksums, nor while the page reports a save under way, nor through electron-updater's own install on quit.
- **The bots on this computer start at once.** With no update at launch to wait for, the app in local mode starts its server as it opens, before the page loads, as it did before 0041.
- **One channel, kept by the server.** The server's `Settings.updateChannel` is the channel. Settings shows one choice, "Updates for the server and its apps", which goes to the server, on the web, the desktop app and the phone alike; a browser has no channel of its own, since its server serves it. Whenever the server's update status names its channel and an app is on another, the app moves to it (`followServerChannel` in `@j3-bots/client-runtime`), once nothing of its own update is on its way or installing. So an app whose channel differed before 0.18.0 takes the server's the first time it reads it.
- **An app keeps the channel it followed last.** The desktop app (`updateChannel` in its settings) and the phone (`j3:appUpdateChannel`) keep it for the checks they make before they reach the server, as the desktop app's at launch, and stay on it while no server names one: an app that is not paired, or one paired with a server older than update channels. An app the server cannot name a channel to shows no choice for one.
- **Protocol 11 holds, and no route changes.** The server has said its channel in its update status, and taken a change of it, since update channels came in. The bridge between the desktop app's main process and its page drops the launch's state, which both read from the same build.

## Costs

- **An operator who never quits keeps the older version.** An app left open, or put to sleep instead of quit, runs the version it started on until the operator presses "Update now" or "Restart to update". The prompt asks again a day after "Later", sooner for a newer release, and Settings says the update is ready.
- **One channel for every app.** An operator cannot try nightly builds on one computer while the others stay on Stable, short of pointing that computer at another server.
- **The windows of a Windows install were not watched.** That the download and its checks leave the app usable on Windows rests on the code being the same as on Linux.

## Rejected

- **Keeping the install at launch, with its work moved off the main thread.** Nothing on the main thread held it. The operator waited on the download and the install themselves, which no thread can make shorter.
- **Opening the page while the launch's update downloads, then restarting by itself.** A restart the operator did not ask for cuts what they are doing, as 0041 already found.
- **A channel per app, defaulting to the server's.** Two settings that must agree for the update prompt to work, which is what the owner asked to be rid of.
- **The channel kept by each app and pushed to the server.** Several apps paired with one server would each push their own, and the last one to start would win. The server is the one place they all share.
