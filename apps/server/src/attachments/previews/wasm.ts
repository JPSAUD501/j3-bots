// SPDX-License-Identifier: AGPL-3.0-or-later

// Where the preview codecs' WebAssembly is, which the build copies beside the
// bundled worker (`vite.config.ts`) and the worker reads (`codecs.ts`).

/**
 * The codecs' WebAssembly files, by the name they are kept under beside the
 * bundled worker, and the module each comes from in a checkout. The encoder
 * is the SIMD build, which every Node J3 Bots runs on has.
 */
export const CODEC_FILES = {
  "mozjpeg_dec.wasm": "@jsquash/jpeg/codec/dec/mozjpeg_dec.wasm",
  "squoosh_png_bg.wasm": "@jsquash/png/codec/pkg/squoosh_png_bg.wasm",
  "webp_dec.wasm": "@jsquash/webp/codec/dec/webp_dec.wasm",
  "webp_enc_simd.wasm": "@jsquash/webp/codec/enc/webp_enc_simd.wasm",
} as const;
export type CodecFile = keyof typeof CODEC_FILES;

/**
 * Where the bundled worker keeps the codecs' files, beside it. From source,
 * the packages hold them.
 */
export const BUNDLED_CODECS = "codecs";
