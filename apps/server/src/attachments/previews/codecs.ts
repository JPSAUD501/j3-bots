// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- The codecs' WebAssembly is read from beside the code that loads it, in the preview worker, which runs no Effect platform of its own.
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import decodeJpeg, { init as initJpegDecoder } from "@jsquash/jpeg/decode.js";
import decodePng, { init as initPngDecoder } from "@jsquash/png/decode.js";
import decodeWebp, { init as initWebpDecoder } from "@jsquash/webp/decode.js";
import encodeWebp, { init as initWebpEncoder } from "@jsquash/webp/encode.js";
import { downscale, MAX_DECODED_PIXELS, type Pixels, previewSize, readHeader } from "./picture.ts";
import { BUNDLED_CODECS, CODEC_FILES, type CodecFile } from "./wasm.ts";

// The codecs a preview is made with: Squoosh's MozJPEG, libwebp and Rust's
// png, compiled to WebAssembly, through jSquash (decision 0155). They run in
// the preview worker (`worker.ts`), whose thread a decode holds.

/** The quality of a preview's WebP: a photo in a bubble, not one opened. */
const PREVIEW_QUALITY = 75;

const codecBytes = (file: CodecFile): Uint8Array => {
  const here = new URL(import.meta.url);
  const location = here.pathname.endsWith(".ts")
    ? NodeModule.createRequire(here).resolve(CODEC_FILES[file])
    : new URL(`${BUNDLED_CODECS}/${file}`, here);
  return NodeFS.readFileSync(location);
};

/** An Emscripten module's own bytes, which it would otherwise fetch as a web page does. */
const emscripten = (file: CodecFile) => ({ noInitialRun: true, wasmBinary: codecBytes(file) });

let ready: Promise<void> | undefined;
const loadCodecs = () => {
  ready ??= Promise.all([
    initJpegDecoder(emscripten("mozjpeg_dec.wasm")),
    initPngDecoder(codecBytes("squoosh_png_bg.wasm")),
    initWebpDecoder(emscripten("webp_dec.wasm")),
    initWebpEncoder(emscripten("webp_enc_simd.wasm")),
  ]).then(() => undefined);
  return ready;
};

/** What a decoder answered, if it is pixels. */
const asPixels = (decoded: unknown): Pixels | null => {
  if (
    typeof decoded !== "object" ||
    decoded === null ||
    !("data" in decoded) ||
    !("width" in decoded) ||
    !("height" in decoded)
  ) {
    return null;
  }
  const { data, width, height } = decoded;
  return data instanceof Uint8ClampedArray &&
    typeof width === "number" &&
    typeof height === "number" &&
    data.length === width * height * 4
    ? { data, width, height }
    : null;
};

/** A copy of `bytes` in a buffer of its own, as the decoders take them. */
const ownBuffer = (bytes: Uint8Array) => new Uint8Array(bytes).buffer;

const decode = async (bytes: Uint8Array, mediaType: string): Promise<unknown> => {
  switch (mediaType) {
    case "image/jpeg":
      // Turned as its Exif orientation says, as a browser shows it.
      return decodeJpeg(ownBuffer(bytes), { preserveOrientation: true });
    case "image/png":
      return decodePng(ownBuffer(bytes));
    case "image/webp":
      return decodeWebp(ownBuffer(bytes));
    default:
      return null;
  }
};

/**
 * A preview of the image `bytes` of `mediaType`: at most `PREVIEW_EDGE` on
 * its longest edge, turned upright, as WebP, carrying nothing but its pixels
 * (no Exif, no location, no color profile). Null when the image is better
 * shown as it is: a GIF or an animated WebP, which would stand still; one
 * larger than `MAX_DECODED_PIXELS`; or bytes that do not decode as an image.
 */
export const makePreview = async (
  bytes: Uint8Array,
  mediaType: string,
): Promise<Uint8Array<ArrayBuffer> | null> => {
  const header = readHeader(bytes, mediaType);
  if (
    header === null ||
    header.animated ||
    header.width * header.height === 0 ||
    header.width * header.height > MAX_DECODED_PIXELS
  ) {
    return null;
  }
  await loadCodecs();
  const pixels = asPixels(await decode(bytes, mediaType).catch(() => null));
  if (pixels === null) return null;
  const size = previewSize(pixels.width, pixels.height);
  const small =
    size.width === pixels.width && size.height === pixels.height
      ? pixels
      : downscale(pixels, size.width, size.height);
  const encoded: unknown = await encodeWebp(
    { data: small.data, width: small.width, height: small.height, colorSpace: "srgb" },
    { quality: PREVIEW_QUALITY },
  );
  return encoded instanceof ArrayBuffer ? new Uint8Array(encoded) : null;
};
