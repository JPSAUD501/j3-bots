// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- The release workflow reads the files in this folder, and the apps the media folder, so the test reads them as they are on disk.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { MAX_HIGHLIGHT_LENGTH, MAX_HIGHLIGHTS } from "@j3-bots/contracts";
import { describe, expect, it } from "vite-plus/test";
import { RELEASE_NOTES } from "./catalog.ts";
import { RELEASE_NOTES_VERSIONS, spansOf } from "./index.ts";
import {
  MAX_IMAGE_BYTES,
  MAX_MEDIA_SIDE,
  MAX_RELEASE_MEDIA_BYTES,
  MAX_VIDEO_BYTES,
} from "./limits.ts";
import type { Media, ReleaseNotes } from "./types.ts";

const MEDIA = NodePath.join(import.meta.dirname, "../../../../docs/releases/media");

/** A WebP's pixels, read from its header: a lossy, a lossless or an extended file. */
const webpSize = (bytes: Buffer): { readonly width: number; readonly height: number } => {
  if (bytes.toString("ascii", 0, 4) !== "RIFF" || bytes.toString("ascii", 8, 12) !== "WEBP")
    throw new Error("not a WebP");
  const chunk = bytes.toString("ascii", 12, 16);
  if (chunk === "VP8X")
    return { width: bytes.readUIntLE(24, 3) + 1, height: bytes.readUIntLE(27, 3) + 1 };
  if (chunk === "VP8 ")
    return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
  if (chunk === "VP8L") {
    const bits = bytes.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  throw new Error(`a WebP chunk this test doesn't read: ${chunk}`);
};

/** The elements of a WebM a video track's pixels are in: Segment, Tracks, TrackEntry, Video. */
const WEBM_PATH = new Set([0x18538067, 0x1654ae6b, 0xae, 0xe0]);

/** A WebM's pixels, read from its first video track's PixelWidth and PixelHeight. */
const webmSize = (bytes: Buffer): { readonly width: number; readonly height: number } => {
  /** An EBML size at `at`: how many bytes it takes, and its value, null when unknown. */
  const sizeAt = (at: number): { readonly length: number; readonly value: number | null } => {
    const first = bytes[at] ?? 0;
    const length = Math.clz32(first) - 23;
    if (length < 1 || length > 8) throw new Error("not a WebM");
    let value = first & (0xff >> length);
    let unknown = value === 0xff >> length;
    for (let index = 1; index < length; index += 1) {
      const byte = bytes[at + index] ?? 0;
      value = value * 256 + byte;
      unknown &&= byte === 0xff;
    }
    return { length, value: unknown ? null : value };
  };
  const pixels: { width?: number; height?: number } = {};
  const walk = (start: number, end: number): void => {
    let at = start;
    while (at < end && (pixels.width === undefined || pixels.height === undefined)) {
      // An element's id keeps its length's marker, so it is its bytes as they are.
      const idLength = Math.clz32(bytes[at] ?? 0) - 23;
      const id = bytes.readUIntBE(at, idLength);
      const size = sizeAt(at + idLength);
      const body = at + idLength + size.length;
      const stop = size.value === null ? end : Math.min(end, body + size.value);
      if (WEBM_PATH.has(id)) walk(body, stop);
      else if (id === 0xb0) pixels.width = bytes.readUIntBE(body, stop - body);
      else if (id === 0xba) pixels.height = bytes.readUIntBE(body, stop - body);
      at = stop;
    }
  };
  walk(0, bytes.byteLength);
  if (pixels.width === undefined || pixels.height === undefined)
    throw new Error("a WebM without a video track's pixels");
  return { width: pixels.width, height: pixels.height };
};

const mediaOf = (notes: ReleaseNotes): ReadonlyArray<Media> => [
  ...(notes.hero === undefined ? [] : [notes.hero]),
  ...notes.areas.flatMap((area) => area.features.flatMap((feature) => feature.media ?? [])),
];

describe("release notes", () => {
  // The release workflow refuses a tag with no `v<x.y.z>.ts` here, and reads
  // nothing else: so each such file must be listed, as the release it names.
  it("list every release's file, once, as the release its name says, and its number", () => {
    const files = NodeFS.readdirSync(import.meta.dirname)
      .flatMap((name) => /^v(\d+\.\d+\.\d+)\.ts$/.exec(name)?.[1] ?? [])
      .sort();
    expect(RELEASE_NOTES.map((notes) => notes.version).sort()).toEqual(files);
    expect([...RELEASE_NOTES_VERSIONS].sort()).toEqual(files);
  });

  it.each(RELEASE_NOTES)(
    "$version has up to the update prompt's highlights, each short enough and about one of its features",
    (notes) => {
      expect(notes.highlights.length).toBeLessThanOrEqual(MAX_HIGHLIGHTS);
      const features = notes.areas.flatMap((area) => area.features);
      for (const highlight of notes.highlights) {
        expect(features).toContain(highlight.feature);
        for (const text of Object.values(highlight.text))
          expect(
            spansOf(text)
              .map((span) => span.text)
              .join("").length,
          ).toBeLessThanOrEqual(MAX_HIGHLIGHT_LENGTH);
      }
    },
  );

  // An app names each file by its address in the repository; a file not
  // named, or over its size, would stay in the repository for good.
  it.each(RELEASE_NOTES)(
    "$version's media folder holds exactly the files it names, within their sizes",
    (notes) => {
      const folder = NodePath.join(MEDIA, `v${notes.version}`);
      const media = mediaOf(notes);
      const named = media.flatMap((item) =>
        item.kind === "video" ? [item.file, item.poster] : [item.file],
      );
      const onDisk = NodeFS.existsSync(folder) ? NodeFS.readdirSync(folder) : [];
      expect([...onDisk].sort()).toEqual([...new Set(named)].sort());
      let total = 0;
      for (const item of media) {
        const still = NodeFS.readFileSync(
          NodePath.join(folder, item.kind === "video" ? item.poster : item.file),
        );
        expect(webpSize(still), `${item.file}'s pixels`).toEqual({
          width: item.width,
          height: item.height,
        });
        expect(Math.max(item.width, item.height)).toBeLessThanOrEqual(MAX_MEDIA_SIDE);
        total += still.byteLength;
        expect(still.byteLength, item.file).toBeLessThanOrEqual(MAX_IMAGE_BYTES);
        if (item.kind === "video") {
          const clip = NodeFS.readFileSync(NodePath.join(folder, item.file));
          expect(webmSize(clip), `${item.file}'s pixels`).toEqual({
            width: item.width,
            height: item.height,
          });
          expect(clip.byteLength, item.file).toBeLessThanOrEqual(MAX_VIDEO_BYTES);
          total += clip.byteLength;
        }
      }
      expect(total).toBeLessThanOrEqual(MAX_RELEASE_MEDIA_BYTES);
    },
  );
});

describe("a note's text", () => {
  it("is code between backticks and plain text around it, an unpaired backtick kept", () => {
    expect(spansOf("Run `j3-bots update` now")).toEqual([
      { code: false, text: "Run ", at: 0 },
      { code: true, text: "j3-bots update", at: 5 },
      { code: false, text: " now", at: 20 },
    ]);
    expect(spansOf("a `b` c`d")).toEqual([
      { code: false, text: "a ", at: 0 },
      { code: true, text: "b", at: 3 },
      { code: false, text: " c`d", at: 5 },
    ]);
  });
});
