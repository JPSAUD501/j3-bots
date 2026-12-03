// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- Tests read the encoders' WebAssembly from their packages, as the preview worker reads its codecs'.
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import encodeJpeg, { init as initJpegEncoder } from "@jsquash/jpeg/encode.js";
import encodePng, { init as initPng } from "@jsquash/png/encode.js";
import decodeWebp, { init as initWebpDecoder } from "@jsquash/webp/decode.js";
import type { Pixels } from "../attachments/previews/picture.ts";

// Images for tests: painted, encoded as a camera or a screenshot would be,
// and the previews made of them read back.

const require = NodeModule.createRequire(import.meta.url);
const wasm = (module: string) => NodeFS.readFileSync(require.resolve(module));

let ready: Promise<void> | undefined;
const loadEncoders = () => {
  ready ??= Promise.all([
    initJpegEncoder({
      noInitialRun: true,
      wasmBinary: wasm("@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm"),
    }),
    initPng(wasm("@jsquash/png/codec/pkg/squoosh_png_bg.wasm")),
    initWebpDecoder({
      noInitialRun: true,
      wasmBinary: wasm("@jsquash/webp/codec/dec/webp_dec.wasm"),
    }),
  ]).then(() => undefined);
  return ready;
};

type Color = readonly [red: number, green: number, blue: number, alpha: number];

/** An image `width` by `height`, each pixel the color `at` gives it. */
export const paint = (
  width: number,
  height: number,
  at: (x: number, y: number) => Color,
): Pixels => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) data.set(at(x, y), (y * width + x) * 4);
  }
  return { data, width, height };
};

/** The color at `x`, `y` of `pixels`. */
export const colorAt = (pixels: Pixels, x: number, y: number): Color => {
  const at = (y * pixels.width + x) * 4;
  const channel = (offset: number) => pixels.data[at + offset] ?? 0;
  return [channel(0), channel(1), channel(2), channel(3)];
};

/** "MM", big-endian, and TIFF's mark. */
const BIG_ENDIAN_TIFF = [0x4d, 0x4d, 0x00, 0x2a];

const big16 = (value: number) => [(value >> 8) & 0xff, value & 0xff];
const big32 = (value: number) => [...big16(value >>> 16), ...big16(value & 0xffff)];

/**
 * An Exif block as a camera writes one: the orientation a viewer turns the
 * image by, and a description, which stands for what a camera says of where
 * and how a photo was taken.
 */
const exifBlock = (orientation: number, description: string) => {
  const text = [...new TextEncoder().encode(description), 0];
  // Big-endian TIFF, its first directory right after the header, with two entries.
  const directory = 8;
  const textAt = directory + 2 + 2 * 12 + 4;
  const tiff = [
    ...BIG_ENDIAN_TIFF,
    ...big32(directory),
    ...big16(2),
    // ImageDescription, ASCII, its text after the directory.
    ...big16(0x010e),
    ...big16(2),
    ...big32(text.length),
    ...big32(textAt),
    // Orientation, one SHORT, in the entry itself.
    ...big16(0x0112),
    ...big16(3),
    ...big32(1),
    ...big16(orientation),
    ...big16(0),
    // No next directory.
    ...big32(0),
    ...text,
  ];
  const payload = [...new TextEncoder().encode("Exif"), 0, 0, ...tiff];
  return [0xff, 0xe1, ...big16(payload.length + 2), ...payload];
};

/** `pixels` as a JPEG, with an Exif block after its start when `exif` is given. */
export const jpegOf = async (
  pixels: Pixels,
  exif?: { readonly orientation: number; readonly description: string },
): Promise<Uint8Array> => {
  await loadEncoders();
  const encoded: unknown = await encodeJpeg(
    { data: pixels.data, width: pixels.width, height: pixels.height, colorSpace: "srgb" },
    { quality: 95 },
  );
  if (!(encoded instanceof ArrayBuffer)) throw new Error("The JPEG encoder gave no bytes.");
  const jpeg = new Uint8Array(encoded);
  if (exif === undefined) return jpeg;
  return new Uint8Array([
    ...jpeg.subarray(0, 2),
    ...exifBlock(exif.orientation, exif.description),
    ...jpeg.subarray(2),
  ]);
};

/** `pixels` as a PNG. */
export const pngOf = async (pixels: Pixels): Promise<Uint8Array> => {
  await loadEncoders();
  const encoded: unknown = await encodePng({
    data: pixels.data,
    width: pixels.width,
    height: pixels.height,
    colorSpace: "srgb",
  });
  if (!(encoded instanceof ArrayBuffer)) throw new Error("The PNG encoder gave no bytes.");
  return new Uint8Array(encoded);
};

/** The pixels of a WebP. */
export const webpPixels = async (bytes: Uint8Array): Promise<Pixels> => {
  await loadEncoders();
  const decoded: unknown = await decodeWebp(new Uint8Array(bytes).buffer);
  if (
    typeof decoded === "object" &&
    decoded !== null &&
    "data" in decoded &&
    "width" in decoded &&
    "height" in decoded &&
    decoded.data instanceof Uint8ClampedArray &&
    typeof decoded.width === "number" &&
    typeof decoded.height === "number"
  ) {
    return { data: decoded.data, width: decoded.width, height: decoded.height };
  }
  throw new Error("Not a WebP.");
};

/** The names of a WebP's chunks, in order: what its file holds besides the picture. */
export const webpChunks = (bytes: Uint8Array): ReadonlyArray<string> => {
  const names: Array<string> = [];
  const text = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
  for (let at = 12; at + 8 <= bytes.length;) {
    const size =
      (bytes[at + 4] ?? 0) |
      ((bytes[at + 5] ?? 0) << 8) |
      ((bytes[at + 6] ?? 0) << 16) |
      ((bytes[at + 7] ?? 0) << 24);
    names.push(text(at));
    at += 8 + size + (size % 2);
  }
  return names;
};
