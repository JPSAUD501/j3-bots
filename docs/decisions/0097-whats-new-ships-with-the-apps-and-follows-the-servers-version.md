# 0097: What's new ships with the apps, and follows the server's version

**Status:** Accepted. Amended by [0106](0106-quotes-sit-in-the-field-and-nothing-sits-under-it.md): the roster's row shows only while something is unseen, and What's new is always in Settings → About. Amended by [0124](0124-a-releases-notes-are-one-typed-file-that-opens-after-an-update.md): What's new is each release's notes, with pictures and clips, from one typed file per release, and it opens by itself once after an update unless the person turned that off.

## Context

The update prompt shows a release's highlights, read from the release notes, and links to the notes, but only before an update ([decision 0051](0051-an-update-asks-in-front-and-goes-server-first.md)). Once the update is done, nothing says what changed. The notes don't fill that gap: they are in English and written for whoever runs the update, with migrations, protocols and rollbacks. The owner asked for a small "What's new" button that shows the news when J3 Bots updates.

## Decision

**Every client has a "What's new" place that lists what each release lets people do, newest first. Once after an update it carries a quiet mark, "New in 0.14", until it is opened. The text ships with the apps, in every language, and the mark follows the server's version as each device last saw it.**

- **Where it is.** On the web and the desktop, while it is marked, it is a row in the roster's footer, above Settings, where the update prompt's way back already sits, so a non-technical person sees it without opening anything; it is always in Settings → About and updates. On the phone, the roster's header has no room for a row: while it is marked, a quiet line over the roster says "New in 0.14" and opens it, as the update's own line does, and it is always the last row of Settings → About and updates ([decision 0106](0106-quotes-sit-in-the-field-and-nothing-sits-under-it.md): a row already read no longer stays in the roster). Quick access is one conversation and has no footer, so it has none. It also opens by itself once after an update, unless the person turned that off ([decision 0124](0124-a-releases-notes-are-one-typed-file-that-opens-after-an-update.md)); there is no notification.
- **What it says.** Each release's notes, as [decision 0124](0124-a-releases-notes-are-one-typed-file-that-opens-after-an-update.md) lays them out: a summary, highlights, the features by area, each with a picture or a clip, then how to update and what is known not to work. They are written for someone who isn't technical, in English and Brazilian Portuguese.
- **Where the text lives.** One typed file per release, `packages/i18n/src/releaseNotes/v<x.y.z>.ts`, whose every text has every language (`InEveryLanguage`), so a missing translation does not compile; its pictures and clips are in `docs/releases/media/v<x.y.z>/`, loaded from the repository as they show ([decision 0124](0124-a-releases-notes-are-one-typed-file-that-opens-after-an-update.md)). It is not parsed from the GitHub release: the GitHub release is written from it.
- **Which releases show.** A device shows the releases up to the version its server runs. A release candidate or a nightly counts as the release it leads to. An app newer than its server doesn't announce what that server can't do yet. A server older than every release in the catalog shows nothing, and the place is hidden.
- **The mark.** The device keeps the server's version it last saw and the newest release it opened (`j3:whatsNewSeen`, in the browser's storage or the phone's). The server's version comes from the update status every client already reads when it connects and every hour. So a device marks the release once the server it talks to runs it, even if the update was started elsewhere, and keeps showing it offline. The mark names the newest release shown, until that release is opened. A patch release with no entries of its own brings no new mark. A device that kept nothing, a new install or a new browser, takes what its server runs as seen, and carries no mark ([decision 0124](0124-a-releases-notes-are-one-typed-file-that-opens-after-an-update.md)).
- **The release gains a step.** The lead writes the release's notes file before tagging. The release workflow's first job refuses a tag whose commit has no `packages/i18n/src/releaseNotes/v<x.y.z>.ts`, and it reads that file through the API without running the repository's code. A test on every pull request checks that each such file is in the catalog under the version its name says, and that its media is there. So a file the workflow finds is a release the apps show.
- **No protocol change.** Nothing new crosses the wire: the server's version was already in the update status. An older client knows nothing of the catalog and shows nothing until it updates, which is fine.

## Costs

- **A release needs a commit before its tag** for its notes. A patch release needs notes too, even if they only say what it fixed.
- **A new device sees the mark once**, on a release that came out long ago for the people who already used it.
- **Another window of the same browser** keeps its mark until it reloads after What's new was opened in one.

## Rejected

- **Reading the highlights from the release feed after the update.** They are English and written for operators. A client would need the network to show them, and an Android app newer than its server would have nothing to read.
- **Marking by the app's own version.** On the desktop and the phone, the app can run a different version than its server. The features a person can use come with the server.
- **Checking the entries in the server's build.** CI builds stable-looking versions of its own (such as `0.0.1` and `0.0.2` in the upgrade check), which have no entries, so such a check would fail CI's own builds. The release workflow is the one place that knows a build is a release.
