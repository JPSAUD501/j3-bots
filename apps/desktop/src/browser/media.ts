// SPDX-License-Identifier: AGPL-3.0-or-later
import type { MediaAction } from "@j3-bots/desktop-bridge";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { WebContents } from "electron";

// What the person does to a tab's audio and video from the browser's own
// controls (docs/architecture/browser.md, "Audio and video"): play and pause it, and
// put a video in a picture-in-picture window. It runs in the page's renderer
// in a world apart from the page's, which shares the page's elements but none
// of its scripts, as the person's own press: playing and picture in picture
// both want one. Media inside another site's frame is out of its reach.

/** The page's world is 0, Electron's own 999, the bots' pointers' 1710, the icons' 1711. */
const MEDIA_WORLD = 1_712;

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
          .executeJavaScriptInIsolatedWorld(MEDIA_WORLD, [{ code: SCRIPTS[action] }], true)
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
            MEDIA_WORLD,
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

const PageMedia = Schema.Struct({ playing: Schema.Boolean, video: Schema.Boolean });
export type PageMedia = typeof PageMedia.Type;
const decodePageMedia = Schema.decodeUnknownOption(PageMedia);

/**
 * Whether any of the audio and video of `contents`' page plays, and whether
 * it has a video picture in picture can take; none when it cannot be read.
 */
export const mediaOf = (contents: WebContents): Effect.Effect<Option.Option<PageMedia>> =>
  Effect.promise(() =>
    contents.isDestroyed()
      ? Promise.resolve(Option.none())
      : contents
          .executeJavaScriptInIsolatedWorld(MEDIA_WORLD, [
            {
              code: `(() => {
                const all = [...document.querySelectorAll("video, audio")];
                return {
                  playing: all.some((media) => !media.paused && !media.ended),
                  video: all.some((media) => media instanceof HTMLVideoElement && !media.disablePictureInPicture),
                };
              })()`,
            },
          ])
          .then(
            (found: unknown) => decodePageMedia(found),
            () => Option.none(),
          ),
  );
