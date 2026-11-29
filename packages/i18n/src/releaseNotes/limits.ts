// SPDX-License-Identifier: AGPL-3.0-or-later

// How large a release's pictures and clips may be, which the repository keeps
// for good: every app that shows a release's notes loads them from there.
// The tests check every release's media against them, and
// `scripts/release-media.ts` reports a file it made that is over.

/** At most this many bytes for one picture, a `.webp`. */
export const MAX_IMAGE_BYTES = 300_000;
/** At most this many bytes for one clip, a `.webm` of a few seconds, without sound. */
export const MAX_VIDEO_BYTES = 1_500_000;
/** At most this many bytes for all of one release's media. */
export const MAX_RELEASE_MEDIA_BYTES = 5_000_000;
/** At most this many pixels on a picture's or a clip's longer side: twice the page's column. */
export const MAX_MEDIA_SIDE = 1440;
