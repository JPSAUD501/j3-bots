// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vite-plus/test";
import { stillFace } from "../avatarMotion.ts";
import { Canvas } from "./canvas.ts";
import { jpegFile } from "./jpeg.ts";
import { renderAvatarPhoto } from "./photo.ts";

/** The file's segments before its scan, by marker, and the scan's entropy-coded bytes. */
function segments(file: Uint8Array) {
  const found = new Map<number, Uint8Array>();
  let at = 2;
  while (at < file.length) {
    const marker = file[at + 1] ?? 0;
    const length = ((file[at + 2] ?? 0) << 8) | (file[at + 3] ?? 0);
    found.set(marker, file.subarray(at + 4, at + 2 + length));
    at += 2 + length;
    if (marker === 0xda) return { found, scan: file.subarray(at, file.length - 2) };
  }
  throw new Error("The file has no scan");
}

/** The frame's sides, as its baseline start-of-frame says them. */
function sides(file: Uint8Array) {
  const frame = segments(file).found.get(0xc0);
  if (frame === undefined) throw new Error("The file has no baseline frame");
  return {
    height: ((frame[1] ?? 0) << 8) | (frame[2] ?? 0),
    width: ((frame[3] ?? 0) << 8) | (frame[4] ?? 0),
  };
}

describe("jpegFile", () => {
  // Sides that are no multiple of a block, and colors that change everywhere, so
  // the scan holds every kind of symbol and edge blocks repeat their last pixels.
  const canvas = new Canvas(37, 21, [255, 255, 255]);
  for (let y = 0; y < 21; y++) {
    for (let x = 0; x < 37; x++) {
      canvas.pixels.set([x * 7, y * 12, x < 18 ? 30 : 220, 255], (y * 37 + x) * 4);
    }
  }

  it("writes a baseline JFIF of the canvas's sides, from start to end of image", () => {
    const file = jpegFile(canvas, 90);
    expect([...file.subarray(0, 2)]).toEqual([0xff, 0xd8]);
    expect([...file.subarray(-2)]).toEqual([0xff, 0xd9]);
    expect(segments(file).found.has(0xe0)).toBe(true);
    expect(sides(file)).toEqual({ width: 37, height: 21 });
  });

  it("stuffs every 0xff of the scan, so no byte there reads as a marker", () => {
    const { scan } = segments(jpegFile(canvas, 100));
    const after = [...scan].flatMap((byte, i) => (byte === 0xff ? [scan[i + 1]] : []));
    expect(after.length).toBeGreaterThan(0);
    expect(new Set(after)).toEqual(new Set([0]));
  });

  it("refuses a canvas that is not opaque everywhere, and a quality out of range", () => {
    expect(() => jpegFile(new Canvas(8, 8), 90)).toThrow(RangeError);
    expect(() => jpegFile(canvas, 0)).toThrow(RangeError);
    expect(() => jpegFile(canvas, 101)).toThrow(RangeError);
  });

  it("draws an avatar's photo as a JPEG of the size asked", () => {
    const photo = renderAvatarPhoto({ shape: "dome", color: "iris" }, stillFace("idle"), 640);
    expect(sides(photo)).toEqual({ width: 640, height: 640 });
  });
});
