// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * `@j3-bots/design-tokens/photo`: an avatar as a JPEG photo. Its own entry,
 * apart from `raster`, which the web client loads whole, so only what sends a
 * photo loads the JPEG encoder.
 */
import { resolveAvatar, type AvatarFace } from "../avatar.ts";
import { botBubble } from "../botPalette.ts";
import { parseColor, toSrgb8 } from "../color.ts";
import { drawAvatar } from "./avatarRaster.ts";
import { Canvas, isPixelCount } from "./canvas.ts";
import { jpegFile } from "./jpeg.ts";

/**
 * How much of a photo's side its avatar takes: inside the circle a profile
 * photo is cut to, with room around it, as the avatar sits in its own circle
 * in the apps.
 */
const PHOTO_SHARE = 0.62;

/**
 * A still avatar as a JPEG `size` px square, for a profile photo, which can
 * be neither clear nor SVG, as a Telegram bot's: in the middle of a tint of
 * its color, the one its bubbles take, in the light theme, which reads on
 * either theme of the app that shows it. `size` is a whole number of px, at
 * least 1; anything else throws a `RangeError`.
 */
export function renderAvatarPhoto(
  avatar: { readonly shape: string; readonly color: string },
  face: AvatarFace,
  size: number,
): Uint8Array<ArrayBuffer> {
  if (!isPixelCount(size)) {
    throw new RangeError(`An avatar's photo is a whole number of px, at least 1, not ${size}.`);
  }
  const tint = toSrgb8(parseColor(botBubble(resolveAvatar(avatar).color).light));
  const canvas = new Canvas(size, size, tint);
  const side = size * PHOTO_SHARE;
  const corner = (size - side) / 2;
  drawAvatar(canvas, avatar, face, "light", { x: corner, y: corner, size: side });
  return jpegFile(canvas, 90);
}
