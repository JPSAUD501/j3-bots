# 0124: A release's notes are one typed file, with pictures and clips, that opens after an update

**Status:** Accepted. Amends [0097](0097-whats-new-ships-with-the-apps-and-follows-the-servers-version.md) (what What's new shows, where its text comes from, and that it opens by itself), [0106](0106-quotes-sit-in-the-field-and-nothing-sits-under-it.md) (Settings → About's What's new section gains a choice) and [0051](0051-an-update-asks-in-front-and-goes-server-first.md) (where the update prompt's highlights come from). Amended by [0158](0158-updates-come-by-themselves-while-no-one-is-at-work.md) in 0.25: after an update that came by itself the page does not open, and a quiet line says "Updated to 0.25 — see what's new".

## Context

A release was described three times. The notes, `docs/releases/v<x.y.z>.md`, were English Markdown for whoever runs the server: a sentence, "Updating", "What's new" as bold-lead bullets, "Known limits". The lead pasted them into the GitHub release by hand, the update prompt read its highlights from the bold leads there, and the server's build copied their "What's new" into the bots' `j3-app` skill. Apart from them, the apps' What's new (decision 0097) had a few plain lines per release in every language, in `packages/i18n/src/whatsNew/`, and waited behind a quiet "New in 0.18" until someone opened it.

The owner found the notes strange and too plain, and asked for them as Visual Studio Code writes its updates page: a short introduction, highlights, the features grouped by area, each a heading, a paragraph or two and a picture, an animation or a short clip, with the settings and links that go with it. Visual Studio Code also opens that page in its own tab the first time it starts after an update, unless a setting turns that off. The owner asked for the same: on the first open after the server's or the app's version changes.

## Decision

**Each release has one notes file, `packages/i18n/src/releaseNotes/v<x.y.z>.ts`: typed, in every language, with pictures and short clips committed beside it. The apps draw it as What's new, which opens by itself once after an update unless the person turned that off; the release workflow writes it as the GitHub release's description; the server's build writes its text into the `j3-app` skill.**

### One source

- **The file.** A `ReleaseNotes` value: the release's summary (what it is for the person, and the T3 Code it pins), an optional hero picture or clip, up to five highlights, the areas (the browser, the bots, updates…), each with its features, then "Updating" and "Known limits". A feature has a title, one or two short paragraphs, optionally a picture or a clip, where to find it, and the pull requests that brought it. A highlight names the feature it is about by reference, so it cannot point to one the notes don't have. Every text is `InEveryLanguage`, so a missing language does not type-check, and a word between backticks is code; nothing else is marked up.
- **It replaces both.** `docs/releases/v<x.y.z>.md` and `packages/i18n/src/whatsNew/v<x.y.z>.ts` are no longer written; 0.18.0 is the first release in the new form, and its old files are gone. The notes of 0.17.1 and before stay in `docs/releases/` as they were published. Nothing is generated into the repository: the GitHub description and the skill's text are made from the file when they are needed, so there is nothing to keep in step.
- **"Updating" and "Known limits" are in every language too.** The apps show them, below the features and closed, to the same people who read the rest; an English block in a Portuguese page would be a gap the types cannot see.

### Where it shows

- **In the apps**, What's new is a page, a large dialog on the web and the desktop and a screen on Android: each release's number and summary, its highlights, each area's features with their pictures and clips, then "Updating" and "Known limits", closed and lighter. The releases the page had not shown open first, newest first, every one skipped; the earlier ones follow, closed. At its foot, the choice of opening after an update and a link to every release on GitHub. A clip is muted, loops, and loads and plays while it is in view; under reduced motion it waits on its first frame for a press of Play. Either way a button on it pauses it and plays it again, and a clip that cannot load shows what it shows, in words. Opening by itself is not counted as a use of What's new in the usage data; the person opening it is.
- **On GitHub**, the release's description is the notes in English, written by the Release workflow (`scripts/release-notes.ts`, `releaseMarkdown`). It keeps the layout every server reads highlights from, the ones before 0.19.0 included: a "What's new" section that opens with one bold item per highlight. The features follow in that section under deeper headings, which those servers pass over, then "Updating", "Known limits", and the install section the draft was made with. GitHub plays no clip it doesn't host, so a clip shows as its first frame, linking to it.
- **In the `j3-app` skill**, text only: the summary, the highlights and every feature (`releaseText`), without pictures, or "Updating" and "Known limits", which are for the release's page.

### Opening after an update

- **When.** The page opens by itself once, the first time the app shows its roster after the server runs a release with notes this device has not shown, unless the update came by itself (decision 0158): where the server updates itself, or, for the desktop app's own server, where the app does, the roster's quiet line says "Updated to 0.25 — see what's new" instead. It follows the server's version, as decision 0097 does, since the features come with the server; the app's version matters through the notes it carries, which ship with it: an app that updates brings newer notes, and they open once the server runs that release too. An app newer than its server still doesn't announce what that server can't do yet.
- **Not over anything.** Not over the first run, which has no roster, or a pairing, which comes before it; and it waits while the update prompt is up. On the web and the desktop it is a dialog over the shell; on Android, a screen pushed over the roster.
- **Skipped releases come together.** A device that last showed 0.16 and finds 0.19 opens on 0.19, 0.18 and 0.17, newest first.
- **A new device opens nothing.** A device that kept nothing, a new install, a new browser, takes what its server runs as seen: there is nothing it missed, and the first run is not interrupted. A device from before this decision, which kept the server it saw, opens on every release it never opened.
- **The choice.** "Show what's new after an update", on by default, on this device, and kept when another window or app on the same storage writes what it opened: in Settings → About and updates, and at the page's foot. Off, the quiet line still says "Updated to 0.19 — see what's new" until the page is opened, and Settings → About and updates always opens it.

### Where pictures and clips live

**In the repository, in `docs/releases/media/v<x.y.z>/`, committed with the notes, and loaded by the apps from GitHub (`raw.githubusercontent.com/JPSAUD501/j3-bots/main/…`) as each comes into view.**

- **Why not in the apps.** The web client comes with the server, so every release's media would grow the server's package and each app's for good, for pages most people read once.
- **Why not release assets.** A release's files are exactly what `SHA256SUMS` lists and the workflow checks the draft holds nothing else; media there would join the signed set, or need an exception to that check. They would also exist only once the release does, so a release candidate, the gallery and the pull request that adds the notes could not show them, and a reviewer could not see them.
- **Why the repository.** The media is reviewed in the notes' pull request, served from one place the moment it merges, before any tag, and at the same address for every app that ever names it: a release's media is never changed or removed after it is released (a fix comes under another name). The web client's development server serves the same folder, so a lead sees the page before it merges.
- **Offline.** The notes' text ships with the app; a picture that cannot load shows what it shows, in words, in its place.
- **Sizes.** WebP pictures up to 300 kB, WebM (VP9) clips without sound up to 1.5 MB, at most 1440 pixels on a side, and 5 MB for one release in all. Each is taken at twice the size it shows at. The tests check every release's folder against its notes: exactly the files they name, at the pixels they say, within those sizes.
- **Content policy.** The desktop app's page allows pictures and media from `raw.githubusercontent.com`; the server's page sets no policy on them.

### Making them

`scripts/release-media.ts` takes a picture or a clip of an element of a page a browser can open, the web client's gallery or a development server, with Playwright and the system's ffmpeg, and encodes it as the notes take it, a clip with its first frame as its poster. A recording made another way, such as the desktop app under Xvfb, goes through its `encode`. [Release media](../operations/release-media.md) is the recipe.

### The release

The lead writes the notes file, lists it, and commits it with its media before tagging. The Release workflow's first job refuses a tag whose commit has no notes file (one check, where there were two); the server's linux-x64 job writes the description from it, and the publish job, which runs nothing of the repository's, writes it on the draft above the install section. Nothing is pasted by hand.

## Costs

- **A page opens by itself.** Decision 0097 rejected that, since it came right after the update prompt. It now waits for the prompt to be gone, opens once, and can be turned off; the owner asked for it.
- **Every release's text is written in both languages**, "Updating" and "Known limits" included, which is longer work for the lead than English notes and a few plain lines.
- **Media leaves the repository for good,** within the sizes above.
- **Opening the page reaches GitHub** from the device for its pictures and clips. A device that cannot reach GitHub reads the page without them.
- **The releases before 0.18.0 are no longer in What's new.** Their plain entries were not converted: the page links every release on GitHub instead.
- **The Android app gains a native module,** `expo-video`, for its clips.

## Rejected

- **Generating the TypeScript from Markdown, or Markdown from the TypeScript into the repository.** Either is a second copy to keep in step, and Markdown gives no type safety for a missing language.
- **MDX.** It would need a compiler in every client and still check no language.
- **Shipping the media with the apps.** It grows the server's package and the Android app for every release ever made.
- **Release assets.** See above.
- **Opening on the app's version alone.** A desktop or Android app newer than its server would announce what that server can't do.
- **Opening the page on a new device.** A new person learns nothing from a release that came out before they started, and it would interrupt the first run.
