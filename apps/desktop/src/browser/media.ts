// SPDX-License-Identifier: AGPL-3.0-or-later
import { MediaArtwork, type MediaAction, MediaPosition } from "@j3-bots/desktop-bridge";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { WebContents } from "electron";
import { fetchThroughPage } from "./pageFetch.ts";
import { ISOLATED_WORLD } from "./worlds.ts";

// What the person does to a tab's audio and video from the browser's own
// controls (docs/architecture/browser.md, "Audio and video"): play and pause it,
// move it on or back, loop it or show its own controls, and put a video in a
// picture-in-picture window, and what the media list shows of it: what the
// page says plays (its Media Session metadata), its artwork, and where it is.
// It runs in the page's renderer in a world apart from the page's, which
// shares the page's elements and its metadata but none of its scripts, as the
// person's own press: playing and picture in picture both want one. Media
// inside another site's frame is out of its reach.

/**
 * The element the controls act on: the one that plays, else one the pause
 * kept, else the first that has played.
 */
const CURRENT = `(() => {
  const all = [...document.querySelectorAll("video, audio")];
  const kept = globalThis.j3Paused;
  return all.find((media) => !media.paused && !media.ended)
    ?? all.find((media) => kept !== undefined && kept.has(media))
    ?? all.find((media) => media.currentTime > 0)
    ?? null;
})`;

/**
 * Pauses what plays, and keeps which it paused, in this world alone, so
 * play resumes those; with none kept, the first that has played.
 */
const SCRIPTS: Readonly<Record<MediaAction, string>> = {
  pause: `(() => {
    const kept = (globalThis.j3Paused ??= new WeakSet());
    for (const media of document.querySelectorAll("video, audio")) {
      if (!media.paused) { kept.add(media); media.pause(); }
    }
  })()`,
  play: `(() => {
    const kept = globalThis.j3Paused ?? new WeakSet();
    const all = [...document.querySelectorAll("video, audio")];
    const resumed = all.filter((media) => media.paused && kept.has(media));
    const playing = resumed.length > 0 ? resumed : all.filter((media) => media.paused && media.currentTime > 0).slice(0, 1);
    for (const media of playing) media.play().catch(() => undefined);
  })()`,
  pictureInPicture: `(async () => {
    if (document.pictureInPictureElement !== null) return void (await document.exitPictureInPicture());
    const videos = [...document.querySelectorAll("video")].filter((video) => !video.disablePictureInPicture);
    const area = (video) => video.clientWidth * video.clientHeight;
    const video = videos.find((each) => !each.paused) ?? videos.toSorted((a, b) => area(b) - area(a))[0];
    if (video !== undefined) await video.requestPictureInPicture();
  })()`,
};

/** Does `action` to the media of `contents`' page, as the person's own press. */
export const mediaAction = (contents: WebContents, action: MediaAction): Effect.Effect<void> =>
  Effect.promise(() =>
    contents.isDestroyed()
      ? Promise.resolve()
      : contents
          .executeJavaScriptInIsolatedWorld(ISOLATED_WORLD.media, [{ code: SCRIPTS[action] }], true)
          .then(
            () => undefined,
            () => undefined,
          ),
  );

/**
 * Puts the video at `x`, `y` of the page in picture in picture, or takes it
 * out: what the page's menu does for a video.
 */
export const pictureInPictureAt = (contents: WebContents, x: number, y: number) =>
  Effect.promise(() =>
    contents.isDestroyed()
      ? Promise.resolve()
      : contents
          .executeJavaScriptInIsolatedWorld(
            ISOLATED_WORLD.media,
            [
              {
                code: `(async () => {
                  const video = document.elementsFromPoint(${Math.round(x)}, ${Math.round(y)}).find((each) => each instanceof HTMLVideoElement);
                  if (video === undefined) return;
                  if (document.pictureInPictureElement === video) await document.exitPictureInPicture();
                  else await video.requestPictureInPicture();
                })()`,
              },
            ],
            true,
          )
          .then(
            () => undefined,
            () => undefined,
          ),
  );

/**
 * Turns the loop, or the own controls, of the audio or video at `x`, `y` of
 * the page on or off: what the page's menu does for it, as Chromium's
 * player actions do.
 */
export const toggleMediaAt = (
  contents: WebContents,
  x: number,
  y: number,
  toggle: "loop" | "controls",
) =>
  inMediaWorld(
    contents,
    `(() => {
      const media = document.elementsFromPoint(${Math.round(x)}, ${Math.round(y)}).find((each) => each instanceof HTMLMediaElement);
      if (media !== undefined) media.${toggle === "loop" ? "loop" : "controls"} = !media.${toggle === "loop" ? "loop" : "controls"};
    })()`,
  );

/** Runs `code` in the page's media world, as the person's own press, and forgets what it answers. */
const inMediaWorld = (contents: WebContents, code: string) =>
  Effect.promise(() =>
    contents.isDestroyed()
      ? Promise.resolve()
      : contents.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD.media, [{ code }], true).then(
          () => undefined,
          () => undefined,
        ),
  );

/** How large the artwork is drawn, a side: twice the 48 pixels the list shows it at. */
const ARTWORK_SIZE = 96;
/** The largest artwork file fetched, and how long it may take. */
const MAX_ARTWORK_FILE_BYTES = 4 * 1024 * 1024;
const ARTWORK_FETCH_MS = 5_000;

const PageMedia = Schema.Struct({
  playing: Schema.Boolean,
  video: Schema.Boolean,
  title: Schema.String,
  artist: Schema.String,
  /** The address of the artwork to draw, of those the page names; empty for none. */
  artwork: Schema.String,
  position: Schema.NullOr(MediaPosition),
});
export type PageMedia = typeof PageMedia.Type;
const decodePageMedia = Schema.decodeUnknownOption(PageMedia);

/**
 * Whether any of the audio and video of `contents`' page plays, whether it
 * has a video picture in picture can take, what the page says plays, the
 * artwork it names that is drawn best at `ARTWORK_SIZE` (the smallest at or
 * above it, else the largest), and where the current one is; none when it
 * cannot be read.
 */
export const mediaOf = (contents: WebContents): Effect.Effect<Option.Option<PageMedia>> =>
  Effect.promise(() =>
    contents.isDestroyed()
      ? Promise.resolve(Option.none())
      : contents
          .executeJavaScriptInIsolatedWorld(ISOLATED_WORLD.media, [
            {
              code: `(() => {
                const all = [...document.querySelectorAll("video, audio")];
                const current = ${CURRENT}();
                const metadata = navigator.mediaSession?.metadata ?? null;
                const side = (sizes) => sizes === "any" ? Infinity : Math.max(0, ...String(sizes).split(/\\s+/).map((size) => Math.max(...size.split("x").map(Number).filter(Number.isFinite), 0)));
                const images = (metadata === null ? [] : [...metadata.artwork])
                  .filter((image) => /^https?:/.test(image.src))
                  .map((image) => ({ src: image.src, side: side(image.sizes) }));
                const big = images.filter((image) => image.side >= ${ARTWORK_SIZE}).toSorted((a, b) => a.side - b.side);
                const artwork = big[0] ?? images.toSorted((a, b) => b.side - a.side)[0];
                const length = current === null ? NaN : current.duration;
                return {
                  playing: all.some((media) => !media.paused && !media.ended),
                  video: all.some((media) => media instanceof HTMLVideoElement && !media.disablePictureInPicture),
                  title: (metadata?.title ?? "").slice(0, 1024),
                  artist: (metadata?.artist ?? "").slice(0, 1024),
                  artwork: artwork !== undefined && artwork.src.length <= 8192 ? artwork.src : "",
                  position: Number.isFinite(length) && length > 0 ? {
                    time: Math.min(current.currentTime, length),
                    duration: length,
                    rate: current.paused || current.ended ? 0 : Math.min(Math.max(current.playbackRate, 0), 16),
                    at: Date.now(),
                  } : null,
                };
              })()`,
            },
          ])
          .then(
            (found: unknown) => decodePageMedia(found),
            () => Option.none(),
          ),
  );

/** Moves what plays on `contents`' page to `time` seconds in, within its length. */
export const mediaSeek = (contents: WebContents, time: number): Effect.Effect<void> =>
  Effect.promise(() =>
    contents.isDestroyed()
      ? Promise.resolve()
      : contents
          .executeJavaScriptInIsolatedWorld(ISOLATED_WORLD.media, [
            {
              code: `(() => {
                const current = ${CURRENT}();
                if (current === null || !Number.isFinite(current.duration)) return;
                current.currentTime = Math.min(Math.max(${JSON.stringify(time)}, 0), current.duration);
              })()`,
            },
          ])
          .then(
            () => undefined,
            () => undefined,
          ),
  );

const decodeArtwork = Schema.decodeUnknownOption(MediaArtwork);

/**
 * The artwork at `url`, fetched as `contents`' page fetches it and drawn in
 * the page's own renderer, as a tab's icon is, so no file a site serves is
 * decoded in the app's process: filling a square of `ARTWORK_SIZE` pixels,
 * as a small JPEG; none when it cannot be had or read.
 */
export const artworkOf = (
  contents: WebContents,
  url: string,
): Effect.Effect<Option.Option<MediaArtwork>> =>
  Effect.gen(function* () {
    const fetched = yield* fetchThroughPage(
      contents,
      url,
      MAX_ARTWORK_FILE_BYTES,
      ARTWORK_FETCH_MS,
    );
    if (Option.isNone(fetched)) return Option.none();
    const { status, type, bytes } = fetched.value;
    if (status < 200 || status > 299 || !type.startsWith("image/") || bytes.length === 0)
      return Option.none();
    const drawn = yield* Effect.promise((): Promise<unknown> =>
      contents.isDestroyed()
        ? Promise.resolve(null)
        : contents
            .executeJavaScriptInIsolatedWorld(ISOLATED_WORLD.media, [
              {
                code: `(async () => {
                  const size = ${ARTWORK_SIZE};
                  const bytes = Uint8Array.from(atob(${JSON.stringify(Buffer.from(bytes).toString("base64"))}), (c) => c.charCodeAt(0));
                  try {
                    const blob = new Blob([bytes], { type: ${JSON.stringify(type)} });
                    // A vector picture is no bitmap: it is read as an image instead.
                    const image = ${JSON.stringify(type === "image/svg+xml")} ? await (async () => {
                      const each = new Image();
                      each.src = URL.createObjectURL(blob);
                      try {
                        await each.decode();
                      } finally {
                        URL.revokeObjectURL(each.src);
                      }
                      return each;
                    })() : await createImageBitmap(blob);
                    const width = image.width || size;
                    const height = image.height || size;
                    const fill = Math.max(size / width, size / height);
                    const canvas = new OffscreenCanvas(size, size);
                    const context = canvas.getContext("2d");
                    if (context === null) return null;
                    context.imageSmoothingQuality = "high";
                    context.fillStyle = "#000";
                    context.fillRect(0, 0, size, size);
                    context.drawImage(image, (size - width * fill) / 2, (size - height * fill) / 2, width * fill, height * fill);
                    const jpeg = new Uint8Array(await (await canvas.convertToBlob({ type: "image/jpeg", quality: 0.85 })).arrayBuffer());
                    let text = "";
                    for (let at = 0; at < jpeg.length; at += 0x8000) text += String.fromCharCode(...jpeg.subarray(at, at + 0x8000));
                    return "data:image/jpeg;base64," + btoa(text);
                  } catch {
                    return null;
                  }
                })()`,
              },
            ])
            .catch(() => null),
    );
    return decodeArtwork(drawn);
  });
