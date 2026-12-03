# Release media

The pictures and short clips of a release's notes ([decision 0124](../decisions/0124-a-releases-notes-are-one-typed-file-that-opens-after-an-update.md)): how they are made, where they go and how large they may be.

## Where they go

In `docs/releases/media/v<x.y.z>/`, committed with the release's notes before it is tagged. The apps load each one from the repository on `main` as What's new shows it, and the GitHub release links the same addresses. So a file is never changed or removed once its release is out: a fix comes under another name, and the old file stays.

The notes name each file (`Media` in `packages/i18n/src/releaseNotes/types.ts`) with its pixels:

```ts
media: {
  kind: "video",
  file: "page-chip.webm",
  poster: "page-chip.webp",
  width: 1164,
  height: 188,
  alt: { en: "What it shows, in words.", "pt-BR": "O que ele mostra, em palavras." },
},
```

The tests check that a release's folder holds exactly the files its notes name, that each picture, each clip and each clip's poster has the pixels its notes say, and that the folder is within the sizes below (`packages/i18n/src/releaseNotes/limits.ts`).

| What | Format | At most |
| --- | --- | --- |
| A picture | WebP | 300 kB |
| A clip | WebM, VP9, no sound, a few seconds | 1.5 MB |
| A clip's poster, its first frame | WebP | 300 kB |
| Either | | 1440 pixels on its longer side |
| All of one release's media | | 5 MB |

Each is taken at twice the size it shows at, so it is sharp on a dense screen: a page shows it at most half as wide as its pixels. Show the feature, not the operator's setup: take it from the gallery's sample team, or a development server with sample data, never from a real server, and nothing personal, no real account, address or key.

## Seeing it before it merges

`vp dev` in `apps/web` serves `docs/releases/media/` itself, so What's new in the development server, and the gallery's What's new frame, show a release's media from the working copy before it reaches `main`. A build loads it from `main` only.

## Making them from a page

`scripts/release-media.ts` drives Chromium through Playwright (`playwright-core`, a dependency of the repository) and encodes with the system's `ffmpeg` and `ffprobe`. The gallery is the usual source: every component in every state, with sample data, and one state alone with `?section=<section>&frame=<frame's label>`.

```sh
cd apps/web && vp dev   # the gallery at http://localhost:5833/gallery

# A picture of one frame of the gallery.
node scripts/release-media.ts shot \
  --url "http://localhost:5833/gallery?section=organizing-the-roster&frame=Behind%20the%20scenes%3A%20a%20bot%20and%20a%20room%2C%20each%20with%20Bring%20back%20to%20the%20list" \
  --selector "[data-gallery-frame]" \
  --out docs/releases/media/v0.18.0/behind-the-scenes.webp

# A clip of an element while steps play: click, type, then hold 1.5 s.
SEL='xpath=//p[starts-with(normalize-space(.), "Composer asking about pages")]/following-sibling::*[1]'
node scripts/release-media.ts clip \
  --url "http://localhost:5833/gallery?section=reply-and-quote" \
  --selector "$SEL" \
  --step "click:$SEL//*[@role='textbox']" --step "press:Control+End" --step "wait:400" \
  --step "type: Which one is shorter?" --seconds 1.5 \
  --out docs/releases/media/v0.18.0/page-chip.webm
```

Each prints the file's pixels and size, for the notes, and says when one is over its size. The options:

- `--selector`: what to keep, the first element that matches; the viewport without it. The gallery shows each state in both themes; the first match is the light one, and `.dark [data-gallery-frame]` is the dark.
- `--width`, `--height`: the viewport, 1280 × 800 unless given. `--scale`: device pixels per CSS pixel, 2 unless given.
- `--theme light|dark`: the color scheme the page is asked for.
- `--step`, in order, repeated: `hover:<css>`, `click:<css>`, `type:<text>` where the focus is, `press:<key>`, `wait:<ms>`. Steps play before a shot, and during a clip.
- `--seconds`: how long a clip goes on after its steps, 5 unless given.
- `--browser <path>`: the Chromium to drive when Playwright's own revision is not installed, such as an older one under `~/.cache/ms-playwright/`.

A clip is the frames Chromium takes of what is kept while the steps play, about ten a second, each held until the next, so it suits a short, calm interaction; spelling marks are turned off in the page's fields. A picture or a clip over its size: crop it to less with `--selector`, shorten the clip, or lower `--scale`.

## The README's screenshots

The README shows the current look from `docs/screenshots/`, made the same way from the gallery's sample team: WebP, at most 300 kB and 1440 pixels on the longer side, each with its alt text and a one-line caption in the README. Unlike a release's media they are replaced in place when the look changes, since only the README names them.

## Making them from the desktop app on Linux

What only the desktop app shows, such as its window's controls or J3 Browser in its own window, is recorded from a virtual screen and encoded the same way:

```sh
# A virtual screen, the app on it in development, and a recording of it.
Xvfb :99 -screen 0 1600x1000x24 &
DISPLAY=:99 pnpm --filter @j3-bots/desktop dev &
ffmpeg -f x11grab -video_size 1600x1000 -framerate 24 -i :99 -t 8 /tmp/desktop.mkv

# The window's part of it, as the notes take it, with its poster.
node scripts/release-media.ts encode --in /tmp/desktop.mkv --crop 1280:800:160:100 \
  --out docs/releases/media/v<x.y.z>/<name>.webm
```

`--crop` is `width:height:x:y` in the recording's pixels. Leave room on the disk: an Electron build needs a few gigabytes. Then add the files to the notes, run `vp run --filter @j3-bots/i18n test`, and look at the page in the gallery's What's new frame.
