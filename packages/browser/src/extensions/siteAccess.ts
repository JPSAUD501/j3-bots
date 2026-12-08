// SPDX-License-Identifier: AGPL-3.0-or-later
import { type BrowserExtensionSite, BrowserExtensionSites } from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type { ExtensionManifest } from "./manifest.ts";
import {
  anyMatches,
  matchPattern,
  narrowToSite,
  type SitePattern,
  sitePattern,
  withinSite,
} from "./matchPattern.ts";

// An extension's site access (decision 0180). Chromium takes the sites an
// extension reaches from its manifest alone, as it loads it, and Electron
// gives an app no way to grant or withhold them at run time. So the person's
// choice is a copy of the extension whose manifest asks for no more than it
// lets: its host permissions and its content scripts' sites narrowed to the
// person's sites, and the sites the person allows no extension on taken out
// where the manifest can say so. The copy keeps the manifest's `key`, so the
// extension keeps its id, and with it what it keeps and its settings.
//
// What a manifest cannot say is left as it is: a host permission for more
// than a blocked site, `<all_urls>` say, cannot leave one site out, so it
// stays, while the content scripts it declares leave that site out
// (`exclude_matches`). Its optional host permissions stay as written: they
// are what it may ask for, which is never granted here.

/** Every site its manifest asks for, and none blocked: nothing is narrowed. */
export const ALL_SITES: BrowserExtensionSites = { access: { _tag: "all" }, blocked: [] };

/** Whether `sites` narrows nothing. */
export const narrowsNothing = (sites: BrowserExtensionSites): boolean =>
  sites.access._tag === "all" && sites.blocked.length === 0;

const sitesOf = (texts: ReadonlyArray<string>): ReadonlyArray<SitePattern> =>
  texts.flatMap((text) => {
    const site = sitePattern(text);
    return site === null ? [] : [site];
  });

/** A match pattern, as MV2's `permissions` held host access too. */
const isHostPattern = (entry: string) => entry === "<all_urls>" || entry.includes("://");

interface Narrowing {
  /** The person's sites, or `null` for every one the extension asks for. */
  readonly specific: ReadonlyArray<SitePattern> | null;
  readonly blocked: ReadonlyArray<SitePattern>;
}

const narrowingOf = (sites: BrowserExtensionSites): Narrowing => ({
  specific: sites.access._tag === "all" ? null : sitesOf(sites.access.sites),
  blocked: sitesOf(sites.blocked),
});

/**
 * `patterns`, an extension's sites, as `narrowing` lets them: each one
 * narrowed to each of the person's sites it shares addresses with, and
 * none a blocked site holds whole. One Chrome would not take is dropped,
 * so nothing this does not read is left reaching more.
 */
const narrowPatterns = (
  patterns: ReadonlyArray<string>,
  narrowing: Narrowing,
): ReadonlyArray<string> => {
  const out: Array<string> = [];
  for (const text of patterns) {
    const pattern = matchPattern(text);
    if (pattern === null) continue;
    const narrowed =
      narrowing.specific === null
        ? [pattern]
        : narrowing.specific.flatMap((site) => {
            const both = narrowToSite(pattern, site);
            return both === null ? [] : [both];
          });
    for (const each of narrowed) {
      if (narrowing.blocked.some((site) => withinSite(each, site))) continue;
      // As written where nothing narrowed it, so an untouched manifest stays the same.
      const written = each === pattern ? text : each.text;
      if (!out.includes(written)) out.push(written);
    }
  }
  return out;
};

const ManifestRecord = Schema.Record(Schema.String, Schema.Unknown);
type ManifestRecord = typeof ManifestRecord.Type;
/** A manifest as `manifest.json` holds it, every key kept: only those narrowed are read. */
const ManifestRecordJson = Schema.fromJsonString(ManifestRecord);
const decodeStrings = Schema.decodeUnknownOption(Schema.Array(Schema.String));
const decodeRecords = Schema.decodeUnknownOption(Schema.Array(ManifestRecord));

/**
 * `manifest` with the sites it reaches narrowed as `sites` says:
 * `host_permissions` and the match patterns of MV2's `permissions`, and each
 * content script's `matches`, a script left with none taken out, and the
 * blocked sites it runs on added to its `exclude_matches`. Every other key
 * is kept as it is, `key` among them.
 */
export const narrowedManifest = (
  manifest: ManifestRecord,
  sites: BrowserExtensionSites,
): ManifestRecord => {
  const narrowing = narrowingOf(sites);
  const next: Record<string, unknown> = { ...manifest };
  const hosts = decodeStrings(manifest["host_permissions"]);
  if (Option.isSome(hosts)) next["host_permissions"] = narrowPatterns(hosts.value, narrowing);
  const permissions = decodeStrings(manifest["permissions"]);
  if (Option.isSome(permissions)) {
    const apis = permissions.value.filter((each) => !isHostPattern(each));
    const narrowed = narrowPatterns(permissions.value.filter(isHostPattern), narrowing);
    next["permissions"] = [...apis, ...narrowed];
  }
  const scripts = decodeRecords(manifest["content_scripts"]);
  if (Option.isSome(scripts))
    next["content_scripts"] = scripts.value.flatMap((script) => {
      const matches = decodeStrings(script["matches"]);
      if (Option.isNone(matches)) return [script];
      const narrowed = narrowPatterns(matches.value, narrowing);
      if (narrowed.length === 0) return [];
      const excluded: ReadonlyArray<string> = Option.getOrElse(
        decodeStrings(script["exclude_matches"]),
        () => [],
      );
      const blockedHere = narrowing.blocked
        .filter((site) =>
          narrowed.some((text) => {
            const pattern = matchPattern(text);
            return pattern !== null && narrowToSite(pattern, site) !== null;
          }),
        )
        .map((site) => site.text)
        .filter((text) => !excluded.includes(text));
      return [
        {
          ...script,
          matches: narrowed,
          ...(blockedHere.length === 0 ? {} : { exclude_matches: [...excluded, ...blockedHere] }),
        },
      ];
    });
  return next;
};

/**
 * Whether the extension whose manifest, as it is loaded, is `manifest` can
 * read and change the page at `url`: a host permission of its takes it, or
 * a content script of its runs there.
 */
export const manifestReaches = (manifest: ExtensionManifest, url: string): boolean =>
  anyMatches(
    [...(manifest.host_permissions ?? []), ...(manifest.permissions ?? []).filter(isHostPattern)],
    url,
  ) ||
  (manifest.content_scripts ?? []).some(
    (script) =>
      anyMatches(script.matches ?? [], url) && !anyMatches(script.exclude_matches ?? [], url),
  );

/** The site of the page at `url`, as the person allows an extension on it: its scheme and host, at any path. */
export const siteOfUrl = (url: string): BrowserExtensionSite | null => {
  const parsed = URL.parse(url);
  if (parsed === null || (parsed.protocol !== "http:" && parsed.protocol !== "https:")) return null;
  const site = sitePattern(`${parsed.protocol}//${parsed.host}/*`);
  return site === null ? null : site.text;
};

/** Whether the site `site` covers `url`. */
export const siteHas = (site: BrowserExtensionSite, url: string): boolean =>
  anyMatches([site], url);

/**
 * What every one of `all` lets an extension reach, none beyond what any one
 * lets: the sites each allows, narrowed to one another's, and every site
 * any one blocks. Nothing narrowed for none.
 */
export const narrowestSites = (all: ReadonlyArray<BrowserExtensionSites>): BrowserExtensionSites =>
  all.reduce<BrowserExtensionSites>((was, each) => {
    const blocked = [...new Set([...was.blocked, ...each.blocked])];
    if (was.access._tag === "all") return { access: each.access, blocked };
    if (each.access._tag === "all") return { access: was.access, blocked };
    const theirs = sitesOf(each.access.sites);
    const sites = [
      ...new Set(
        sitesOf(was.access.sites).flatMap((site) =>
          theirs.flatMap((other) => {
            const both = narrowToSite(site, other);
            return both === null ? [] : [both.text];
          }),
        ),
      ),
    ];
    return { access: { _tag: "specific", sites }, blocked };
  }, ALL_SITES);

/** The file beside a narrowed copy that says what it was made from, so one still true is not made again. */
const MADE_FROM = ".made-from.json";
const MadeFromJson = Schema.fromJsonString(
  Schema.Struct({ source: Schema.String, manifest: Schema.String, sites: BrowserExtensionSites }),
);

/**
 * The folder to load the extension in `source` from, so it reaches only
 * what `sites` lets it: `source` itself when that narrows nothing of its
 * manifest, or else a copy of it in `target` with its manifest narrowed
 * (`narrowedManifest`), its own `_metadata` left out. A copy made from the
 * same folder, manifest and sites before is loaded as it is, unless
 * `fresh`, as for a folder whose other files may have changed since.
 * Fails when the source has no manifest to read.
 */
export const placeWithSites = Effect.fn("extensions.placeWithSites")(function* (input: {
  readonly source: string;
  readonly target: string;
  readonly sites: BrowserExtensionSites;
  readonly fresh: boolean;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const made = `${input.target}${MADE_FROM}`;
  const gone = Effect.all([
    fs.remove(input.target, { recursive: true, force: true }),
    fs.remove(made, { force: true }),
  ]);
  const text = yield* fs.readFileString(path.join(input.source, "manifest.json"));
  const encode = Schema.encodeEffect(ManifestRecordJson);
  const manifest = yield* Schema.decodeEffect(ManifestRecordJson)(text);
  const narrowed = narrowsNothing(input.sites) ? manifest : narrowedManifest(manifest, input.sites);
  const written = yield* encode(narrowed);
  if (written === (yield* encode(manifest))) {
    yield* gone;
    return input.source;
  }
  const stamp = yield* Schema.encodeEffect(MadeFromJson)({
    source: input.source,
    manifest: text,
    sites: input.sites,
  });
  if (!input.fresh) {
    const was = yield* fs.readFileString(made).pipe(Effect.option);
    if (Option.isSome(was) && was.value === stamp && (yield* fs.exists(input.target)))
      return input.target;
  }
  yield* gone;
  yield* fs.makeDirectory(path.dirname(input.target), { recursive: true, mode: 0o700 });
  yield* fs.copy(input.source, input.target);
  yield* fs.remove(path.join(input.target, "_metadata"), { recursive: true, force: true });
  yield* fs.writeFileString(path.join(input.target, "manifest.json"), written);
  yield* fs.writeFileString(made, stamp);
  return input.target;
});

/** Removes the narrowed copy in `target`, if one is there. */
export const removeWithSites = Effect.fn("extensions.removeWithSites")(function* (target: string) {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.remove(target, { recursive: true, force: true });
  yield* fs.remove(`${target}${MADE_FROM}`, { force: true });
});
