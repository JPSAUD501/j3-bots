// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { colorAt, jpegOf, paint, pngOf, webpChunks, webpPixels } from "../../testing/images.ts";
import { makePreview } from "./codecs.ts";
import { downscale, PREVIEW_EDGE } from "./picture.ts";

const RED = [220, 20, 20, 255] as const;
const BLUE = [20, 20, 220, 255] as const;

/** Whether `color` is near `expected`, as a lossy encoding keeps it. */
const near = (color: ReadonlyArray<number>, expected: ReadonlyArray<number>) =>
  color.every((channel, index) => Math.abs(channel - (expected[index] ?? 0)) <= 24);

describe("previews", () => {
  it("turns a photo upright as its Exif says, shrinks it, and keeps nothing but its pixels", async () => {
    // Taken with the camera turned: the sky (red) is on the left as stored.
    const stored = paint(960, 480, (x) => (x < 480 ? RED : BLUE));
    const description = "Taken at 22 Example Street";
    const photo = await jpegOf(stored, { orientation: 6, description });

    const preview = await makePreview(photo, "image/jpeg");
    if (preview === null) return assert.fail("No preview was made.");
    const pixels = await webpPixels(preview);

    // Turned a quarter clockwise: tall, the sky on top, 480 on its longest edge.
    assert.deepStrictEqual([pixels.width, pixels.height], [PREVIEW_EDGE / 2, PREVIEW_EDGE]);
    assert.isTrue(near(colorAt(pixels, 120, 60), RED));
    assert.isTrue(near(colorAt(pixels, 120, 420), BLUE));
    // The picture's own chunks only: no Exif, no XMP, no color profile.
    assert.deepStrictEqual(
      webpChunks(preview).filter((chunk) => !["VP8 ", "VP8L", "VP8X", "ALPH"].includes(chunk)),
      [],
    );
    assert.notInclude(new TextDecoder().decode(preview), description);
  });

  it("keeps a screenshot's transparency, and never makes a small image larger", async () => {
    const icon = paint(64, 32, (x) => (x < 32 ? RED : [0, 255, 0, 0]));

    const preview = await makePreview(await pngOf(icon), "image/png");
    if (preview === null) return assert.fail("No preview was made.");
    const pixels = await webpPixels(preview);

    assert.deepStrictEqual([pixels.width, pixels.height], [64, 32]);
    assert.isTrue(near(colorAt(pixels, 8, 16), RED));
    assert.strictEqual(colorAt(pixels, 56, 16)[3], 0);
  });

  it("shows as it is an image that moves, one too large to decode, and bytes that are no image", async () => {
    const gif = new Uint8Array([...new TextEncoder().encode("GIF89a"), 64, 0, 64, 0, 0, 0, 0]);
    // A PNG that says it is 20,000 pixels square: a billion and more bytes decoded.
    const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    const size = [0, 0, 0x4e, 0x20, 0, 0, 0x4e, 0x20, 8, 6, 0, 0, 0];
    const header = [0, 0, 0, 13, ...new TextEncoder().encode("IHDR"), ...size];
    const huge = new Uint8Array([...signature, ...header]);
    const broken = (await jpegOf(paint(64, 64, () => RED))).subarray(0, 200);

    assert.isNull(await makePreview(gif, "image/gif"));
    assert.isNull(await makePreview(huge, "image/png"));
    assert.isNull(await makePreview(broken, "image/jpeg"));
  });

  it("averages what a pixel covers, weighing colors by how opaque they are", () => {
    // Opaque red beside a transparent pixel whose color is green.
    const pixels = paint(2, 1, (x) => (x === 0 ? [255, 0, 0, 255] : [0, 255, 0, 0]));

    assert.deepStrictEqual([...colorAt(downscale(pixels, 1, 1), 0, 0)], [255, 0, 0, 128]);
  });
});
