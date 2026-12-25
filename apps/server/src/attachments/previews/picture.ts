// SPDX-License-Identifier: AGPL-3.0-or-later

// What a preview is made of, apart from the codecs: the size an image says it
// has before it is decoded, the size of its preview, and the averaging that
// takes it there.

import type { ATTACHMENT_PREVIEW_EDGE } from "@j3-bots/contracts";

/** The clients' own, by its type alone: the worker that makes previews loads none of the contracts. */
export const PREVIEW_EDGE: typeof ATTACHMENT_PREVIEW_EDGE = 480;

/**
 * The most pixels an image may have for the server to decode it, about a
 * 48-megapixel camera's: decoded, it takes four bytes each. A file of a few
 * megabytes can say it is far larger; one past this shows as it is.
 */
export const MAX_DECODED_PIXELS = 50_000_000;

/** Decoded pixels: four bytes each, red, green, blue and alpha, row after row. */
export interface Pixels {
  readonly data: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
}

/** What an image says of itself before it is decoded. */
export interface Header {
  readonly width: number;
  readonly height: number;
  /** A GIF or an animated WebP: its preview would stand still. */
  readonly animated: boolean;
}

const u16be = (bytes: Uint8Array, at: number) => ((bytes[at] ?? 0) << 8) | (bytes[at + 1] ?? 0);
const u16le = (bytes: Uint8Array, at: number) => (bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8);
const u24le = (bytes: Uint8Array, at: number) => u16le(bytes, at) | ((bytes[at + 2] ?? 0) << 16);
const u32be = (bytes: Uint8Array, at: number) => u16be(bytes, at) * 0x10000 + u16be(bytes, at + 2);
const ascii = (bytes: Uint8Array, at: number, text: string) =>
  [...text].every((char, index) => bytes[at + index] === char.charCodeAt(0));

/** A JPEG's frame size, from its first start-of-frame marker. */
const jpegHeader = (bytes: Uint8Array): Header | null => {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let at = 2;
  while (at + 3 < bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1] ?? 0;
    // Fill bytes before a marker.
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    // Markers that stand alone, without a length.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      at += 2;
      continue;
    }
    // The scan begins: no frame came before it.
    if (marker === 0xda || marker === 0xd9) return null;
    const isFrame = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (isFrame) {
      if (at + 9 > bytes.length) return null;
      return { height: u16be(bytes, at + 5), width: u16be(bytes, at + 7), animated: false };
    }
    at += 2 + u16be(bytes, at + 2);
  }
  return null;
};

const pngHeader = (bytes: Uint8Array): Header | null =>
  bytes.length >= 24 &&
  [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((byte, index) => bytes[index] === byte) &&
  ascii(bytes, 12, "IHDR")
    ? { width: u32be(bytes, 16), height: u32be(bytes, 20), animated: false }
    : null;

/** A WebP's canvas: lossy (`VP8 `), lossless (`VP8L`) or extended (`VP8X`). */
const webpHeader = (bytes: Uint8Array): Header | null => {
  if (bytes.length < 30 || !ascii(bytes, 0, "RIFF") || !ascii(bytes, 8, "WEBP")) return null;
  if (ascii(bytes, 12, "VP8 ")) {
    return {
      width: u16le(bytes, 26) & 0x3fff,
      height: u16le(bytes, 28) & 0x3fff,
      animated: false,
    };
  }
  if (ascii(bytes, 12, "VP8L")) {
    if (bytes[20] !== 0x2f) return null;
    const bits =
      (bytes[21] ?? 0) |
      ((bytes[22] ?? 0) << 8) |
      ((bytes[23] ?? 0) << 16) |
      ((bytes[24] ?? 0) << 24);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1, animated: false };
  }
  if (ascii(bytes, 12, "VP8X")) {
    return {
      width: u24le(bytes, 24) + 1,
      height: u24le(bytes, 27) + 1,
      animated: ((bytes[20] ?? 0) & 0x02) !== 0,
    };
  }
  return null;
};

/**
 * The size an image of `mediaType` says it has, read from its first bytes
 * without decoding it; null when they do not say, or are not that type.
 */
export const readHeader = (bytes: Uint8Array, mediaType: string): Header | null => {
  switch (mediaType) {
    case "image/jpeg":
      return jpegHeader(bytes);
    case "image/png":
      return pngHeader(bytes);
    case "image/webp":
      return webpHeader(bytes);
    case "image/gif":
      return bytes.length >= 10 && ascii(bytes, 0, "GIF8")
        ? { width: u16le(bytes, 6), height: u16le(bytes, 8), animated: true }
        : null;
    default:
      return null;
  }
};

/** The size of the preview of an image `width` by `height`: never larger than it. */
export const previewSize = (width: number, height: number) => {
  const longest = Math.max(width, height);
  if (longest <= PREVIEW_EDGE) return { width, height };
  const scale = PREVIEW_EDGE / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
};

/**
 * For each of `to` pixels along an edge of `from`, the source pixels it
 * covers and how much of each: an area average, which keeps every source
 * pixel's share when an image shrinks many times over.
 */
const spans = (from: number, to: number) => {
  const scale = from / to;
  return Array.from({ length: to }, (_, index) => {
    const start = index * scale;
    const end = Math.min(from, start + scale);
    const first = Math.floor(start);
    const weights: Array<number> = [];
    for (let source = first; source < end; source++) {
      weights.push(Math.min(source + 1, end) - Math.max(source, start));
    }
    return { first, weights, total: end - start };
  });
};

/**
 * `pixels` shrunk to `width` by `height` by averaging the area each new pixel
 * covers, one direction and then the other. Colors are weighed by their
 * alpha, so a transparent pixel's color does not bleed into its neighbors.
 */
export const downscale = (pixels: Pixels, width: number, height: number): Pixels => {
  const source = pixels.data;
  const across = spans(pixels.width, width);
  // Each row of the source, `width` wide, premultiplied by alpha.
  const rows = new Float32Array(pixels.height * width * 4);
  for (let y = 0; y < pixels.height; y++) {
    const row = y * pixels.width * 4;
    for (let x = 0; x < width; x++) {
      const span = across[x];
      if (span === undefined) continue;
      let red = 0;
      let green = 0;
      let blue = 0;
      let alpha = 0;
      for (let index = 0; index < span.weights.length; index++) {
        const at = row + (span.first + index) * 4;
        const weight = (span.weights[index] ?? 0) * (source[at + 3] ?? 0);
        red += (source[at] ?? 0) * weight;
        green += (source[at + 1] ?? 0) * weight;
        blue += (source[at + 2] ?? 0) * weight;
        alpha += weight;
      }
      const out = (y * width + x) * 4;
      rows[out] = red / span.total;
      rows[out + 1] = green / span.total;
      rows[out + 2] = blue / span.total;
      rows[out + 3] = alpha / span.total;
    }
  }
  const down = spans(pixels.height, height);
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const span = down[y];
    if (span === undefined) continue;
    for (let x = 0; x < width; x++) {
      let red = 0;
      let green = 0;
      let blue = 0;
      let alpha = 0;
      for (let index = 0; index < span.weights.length; index++) {
        const at = ((span.first + index) * width + x) * 4;
        const weight = span.weights[index] ?? 0;
        red += (rows[at] ?? 0) * weight;
        green += (rows[at + 1] ?? 0) * weight;
        blue += (rows[at + 2] ?? 0) * weight;
        alpha += (rows[at + 3] ?? 0) * weight;
      }
      const out = (y * width + x) * 4;
      // Premultiplied: alpha is the weight the colors carry.
      if (alpha > 0) {
        data[out] = red / alpha;
        data[out + 1] = green / alpha;
        data[out + 2] = blue / alpha;
      }
      data[out + 3] = alpha / span.total;
    }
  }
  return { data, width, height };
};
