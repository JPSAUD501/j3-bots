// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- an app's id is a hash, made at once.
import { createHash } from "node:crypto";
import { BrowserAppId, MAX_APP_NAME } from "@j3-bots/desktop-bridge";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

// Whether a page can be installed as an app (decision 0175), as Chrome
// decides it: a web app manifest Chromium read for the page (`Page.getAppManifest`
// through the tab's debugger), with a name and an icon at least
// `MIN_ICON_SIDE` pixels a side, on a page of a secure origin, whose start
// address is in its scope. Chromium has already resolved the manifest's
// addresses against it, and its start address against the page where it
// named none (**Verified** on Electron 44.10.1).

/** The smallest icon side an installable app's manifest names, as Chrome asks. */
const MIN_ICON_SIDE = 144;

/** An address Chromium resolved, or none where it is empty. */
const Address = Schema.String.check(Schema.isMaxLength(8192));

const Icon = Schema.Struct({
  url: Address,
  sizes: Schema.optional(Schema.String),
  type: Schema.optional(Schema.String),
});

/** What `Page.getAppManifest` answers, as far as it is read here; a page with none has no `manifest`. */
const ManifestAnswer = Schema.Struct({
  url: Schema.String,
  errors: Schema.Array(Schema.Struct({ critical: Schema.Finite })),
  manifest: Schema.optional(
    Schema.Struct({
      id: Schema.optional(Address),
      name: Schema.optional(Schema.String),
      shortName: Schema.optional(Schema.String),
      startUrl: Schema.optional(Address),
      scope: Schema.optional(Address),
      themeColor: Schema.optional(Schema.String),
      icons: Schema.optional(Schema.Array(Icon)),
    }),
  ),
});
const decodeAnswer = Schema.decodeUnknownOption(ManifestAnswer);

/** A page's app, as its manifest describes it. */
export interface FoundApp {
  readonly id: BrowserAppId;
  readonly name: string;
  readonly start: string;
  readonly scope: string;
  /** Its theme color, `#rrggbb`. */
  readonly color: string | null;
  /** Its icons' addresses, the best first. */
  readonly icons: ReadonlyArray<string>;
}

/** Whether a page at `url` is of a secure origin: HTTPS, or the computer's own over HTTP. */
const secure = (url: URL) =>
  url.protocol === "https:" ||
  (url.protocol === "http:" &&
    (url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]"));

/** Whether `url` is in `scope`: of its origin, and under its path. */
export const inScope = (url: string, scope: string): boolean => {
  const at = URL.parse(url);
  const of = URL.parse(scope);
  return (
    at !== null && of !== null && at.origin === of.origin && at.pathname.startsWith(of.pathname)
  );
};

/** `rgba(r,g,b,a)` or `rgb(r,g,b)`, as Chromium gives a color, as `#rrggbb`. */
export const hexOfColor = (color: string): string | null => {
  const match = /^rgba?\((\d{1,3}),\s*(\d{1,3}),\s*(\d{1,3})(?:,\s*[\d.]+)?\)$/.exec(color.trim());
  if (match === null) return null;
  const channels = match.slice(1, 4).map(Number);
  if (channels.some((channel) => channel > 255)) return null;
  return `#${channels.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
};

/** The largest side an icon's `sizes` names: `Infinity` for one drawn for any size. */
const sideOf = (icon: typeof Icon.Type) => {
  const sizes = (icon.sizes ?? "").toLowerCase();
  if (sizes === "any" || (icon.type ?? "").includes("svg")) return Number.POSITIVE_INFINITY;
  return Math.max(0, ...sizes.split(/\s+/).map((size) => Number.parseInt(size, 10) || 0));
};

/** The id of the app whose manifest's id is `manifestId`. */
export const appIdOf = (manifestId: string): BrowserAppId =>
  BrowserAppId.make(createHash("sha256").update(manifestId).digest("hex").slice(0, 32));

/** The app the page at `pageUrl` can be installed as, from what `Page.getAppManifest` answered; `null` for none. */
export const installableOf = (pageUrl: string, answer: unknown): FoundApp | null => {
  const page = URL.parse(pageUrl);
  const read = decodeAnswer(answer);
  if (page === null || !secure(page) || Option.isNone(read)) return null;
  const { url, errors, manifest } = read.value;
  if (url === "" || manifest === undefined || errors.some((error) => error.critical !== 0))
    return null;
  const name = (manifest.name ?? "").trim() || (manifest.shortName ?? "").trim();
  const start = manifest.startUrl ?? "";
  const scope = manifest.scope ?? "";
  if (name === "" || URL.parse(start)?.origin !== page.origin || !inScope(start, scope))
    return null;
  const icons = (manifest.icons ?? [])
    .filter((icon) => URL.parse(icon.url) !== null && sideOf(icon) >= MIN_ICON_SIDE)
    // Drawn for any size first, then the largest.
    .toSorted((one, other) => sideOf(other) - sideOf(one))
    .map((icon) => icon.url);
  if (icons.length === 0) return null;
  return {
    id: appIdOf(manifest.id === undefined || manifest.id === "" ? start : manifest.id),
    name: name.slice(0, MAX_APP_NAME),
    start,
    scope,
    color: manifest.themeColor === undefined ? null : hexOfColor(manifest.themeColor),
    icons,
  };
};

/** The PNG file signature. */
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Whether `bytes` start as a PNG file does. */
export const isPng = (bytes: Uint8Array): boolean =>
  bytes.length > PNG_SIGNATURE.length && PNG_SIGNATURE.every((byte, at) => bytes[at] === byte);

/**
 * `png`, a square PNG `side` pixels a side, as an ICO file holding it, which
 * Windows takes for a shortcut's icon: an ICO may hold a PNG as its image
 * since Windows Vista. A side of 256 is written as 0, as the format says.
 */
export const icoOf = (png: Uint8Array, side: number): Uint8Array => {
  const header = 6;
  const entry = 16;
  const ico = new Uint8Array(header + entry + png.length);
  const view = new DataView(ico.buffer);
  view.setUint16(2, 1, true); // An icon.
  view.setUint16(4, 1, true); // One image.
  ico[header] = side >= 256 ? 0 : side;
  ico[header + 1] = side >= 256 ? 0 : side;
  view.setUint16(header + 4, 1, true); // Color planes.
  view.setUint16(header + 6, 32, true); // Bits per pixel.
  view.setUint32(header + 8, png.length, true);
  view.setUint32(header + 12, header + entry, true);
  ico.set(png, header + entry);
  return ico;
};
