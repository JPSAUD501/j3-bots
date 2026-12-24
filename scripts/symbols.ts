// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- build tooling run by plain Node, outside any Effect program.
//
// A release's symbols: the source map of every bundle it ships, which no
// package carries. A position in a bundle is named the same way wherever it
// is written down (a symbols file, an error report): the artifact, a slash and
// the bundle's own file name, whatever folder the bundle is installed in:
//
//   server/bin.mjs   web/index-B1x2.js   desktop/main.mjs   android/index.android.bundle
//
// The map of each is that name with `.map` after it. Only a hash in its name
// says which build a bundle is of, and not all have one, so the release's
// version goes beside the name.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { field, isRecord, readJson } from "./release-layout.ts";

/** Each artifact, and the folder its build leaves the maps of its bundles in. */
const BUILT_IN = {
  server: "apps/server/dist",
  web: "apps/web/dist/assets",
  desktop: "apps/desktop/dist",
  // The map from Hermes' bytecode, which is what the APK carries, back to the source.
  android: "apps/mobile/android/app/build/generated/sourcemaps/react/release",
} as const;

export type Artifact = keyof typeof BUILT_IN;

export const isArtifact = (value: string): value is Artifact => Object.hasOwn(BUILT_IN, value);

export const ARTIFACTS = Object.keys(BUILT_IN).filter(isArtifact);

const MAP = /\.(?:[cm]?js|bundle)\.map$/;

/** The maps directly in `folder`, by file name. */
export const mapsIn = (folder: string): ReadonlyArray<string> =>
  NodeFS.existsSync(folder)
    ? NodeFS.readdirSync(folder)
        .filter((name) => MAP.test(name))
        .sort()
    : [];

// ---------------------------------------------------------------------------

/** Where in a source each function begins, as Metro encodes it in `x_facebook_sources`. */
export interface FunctionMap {
  readonly names: ReadonlyArray<string>;
  readonly mappings: string;
}

/** What is read of a source map (version 3, without sections). */
interface SourceMapFile {
  readonly names: ReadonlyArray<string>;
  readonly mappings: string;
  readonly sources: ReadonlyArray<string | null>;
  /** The text of each source, in the order of `sources`. */
  readonly sourcesContent: ReadonlyArray<string | null>;
  /** The function map of each source, in the order of `sources`: only Metro's maps have them. */
  readonly functionMaps: ReadonlyArray<FunctionMap | undefined>;
}

const isTexts = (value: unknown): value is ReadonlyArray<string> =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

const isNullableTexts = (value: unknown): value is ReadonlyArray<string | null> =>
  Array.isArray(value) && value.every((item) => item === null || typeof item === "string");

/** A source's metadata is a list, whose first item is its function map. */
const readFunctionMap = (metadata: unknown): FunctionMap | undefined => {
  const map: unknown = Array.isArray(metadata) ? metadata[0] : undefined;
  const names = field(map, "names");
  const mappings = field(map, "mappings");
  return isTexts(names) && typeof mappings === "string" ? { names, mappings } : undefined;
};

export const readSourceMap = (file: string): SourceMapFile => {
  const raw = readJson(file);
  const names = field(raw, "names");
  const mappings = field(raw, "mappings");
  const sources = field(raw, "sources");
  const sourcesContent = field(raw, "sourcesContent") ?? [];
  if (
    field(raw, "version") !== 3 ||
    !isTexts(names) ||
    typeof mappings !== "string" ||
    !isNullableTexts(sources) ||
    !isNullableTexts(sourcesContent)
  ) {
    throw new Error(`${file} is not a source map of version 3 with its mappings in one piece.`);
  }
  const metadata = field(raw, "x_facebook_sources");
  const functionMaps = Array.isArray(metadata) ? metadata.map(readFunctionMap) : [];
  return { names, mappings, sources, sourcesContent, functionMaps };
};

const withLf = (text: string) => text.replaceAll("\r\n", "\n");

/** The folder pnpm keeps a package in, whose name it cuts at another length on Windows. */
const PNPM_FOLDER = /(^|\/)node_modules\/\.pnpm\/[^/]+\/node_modules\//g;

/**
 * Copies the maps the build of `artifact` left in the checkout at `root` to
 * `<out>/<artifact>/`, and says how many. Each names its sources by their path
 * in the repository, with a dependency's in `node_modules/<package>/`, and
 * holds their text with LF line endings, which a checkout on Windows lacks: so
 * the map is the same whichever machine and system built the bundle.
 */
export const stageSymbols = (artifact: Artifact, root: string, out: string): number => {
  const built = NodePath.join(root, BUILT_IN[artifact]);
  const maps = mapsIn(built);
  if (maps.length === 0) throw new Error(`${built} holds no source map. Build ${artifact} first.`);
  const folder = NodePath.join(out, artifact);
  NodeFS.rmSync(folder, { recursive: true, force: true });
  NodeFS.mkdirSync(folder, { recursive: true });
  for (const name of maps) {
    const file = NodePath.join(built, name);
    const raw = readJson(file);
    const { names, sources, sourcesContent } = readSourceMap(file);
    const sourceRoot = field(raw, "sourceRoot");
    const base = NodePath.resolve(built, typeof sourceRoot === "string" ? sourceRoot : "");
    const staged = {
      // What only one engine's tools read (Hermes' `x_facebook_sources`) stays.
      ...(isRecord(raw) ? raw : {}),
      file: name.slice(0, -".map".length),
      sourceRoot: undefined,
      // The React Compiler names what it adds by the source it stands for, over several lines.
      names: names.map(withLf),
      sources: sources.map(
        (source) =>
          source &&
          NodePath.relative(root, NodePath.resolve(base, source.replaceAll("\0", "")))
            .split(NodePath.sep)
            .join("/")
            .replace(PNPM_FOLDER, "$1node_modules/"),
      ),
      sourcesContent: sourcesContent.map((text) => text && withLf(text)),
    };
    NodeFS.writeFileSync(NodePath.join(folder, name), JSON.stringify(staged));
  }
  return maps.length;
};

/** The folders of an artifact's merged symbols that hold the maps of builds that differ. */
export const buildsIn = (folder: string): ReadonlyArray<string> =>
  NodeFS.readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map(({ name }) => name)
    .sort();

/**
 * Brings what several builds of one version staged, a folder each named after
 * its build, into `out`. A bundle may come from more than one, since each
 * desktop package is built on its own system: a name with a hash is kept once
 * per hash, and a name without one is the same bundle in all of them.
 *
 * When it is not, a position in it has two meanings, and both are kept: the
 * first build's map in its place, and any other in a folder that names the
 * builds it is of (`server/desktop-windows/bin.mjs.map`). It is no reason to hold
 * back a release that nothing else is wrong with. Returns those maps.
 */
export const mergeSymbols = (staged: ReadonlyArray<string>, out: string): ReadonlyArray<string> => {
  const differing: Array<string> = [];
  for (const artifact of ARTIFACTS) {
    const into = NodePath.join(out, artifact);
    NodeFS.mkdirSync(into, { recursive: true });
    const folders = staged.map((folder) => NodePath.join(folder, artifact));
    const names = new Set(folders.flatMap(mapsIn));
    if (names.size === 0) throw new Error(`No build staged the symbols of ${artifact}.`);
    for (const name of names) {
      /** The builds of each different map, the first staged first. */
      const builds = new Map<string, { readonly from: string; readonly of: Array<string> }>();
      for (const folder of staged) {
        const from = NodePath.join(folder, artifact, name);
        if (!NodeFS.existsSync(from)) continue;
        // The artifact a job hands its maps over as is `symbols-<build>`.
        const build = NodePath.basename(folder).replace(/^symbols-/, "");
        const digest = NodeCrypto.createHash("sha256")
          .update(NodeFS.readFileSync(from))
          .digest("hex");
        const same = builds.get(digest);
        if (same === undefined) builds.set(digest, { from, of: [build] });
        else same.of.push(build);
      }
      const [first, ...others] = builds.values();
      if (first !== undefined) NodeFS.copyFileSync(first.from, NodePath.join(into, name));
      for (const { from, of } of others) {
        const folder = of.join("+");
        NodeFS.mkdirSync(NodePath.join(into, folder), { recursive: true });
        NodeFS.copyFileSync(from, NodePath.join(into, folder, name));
        differing.push(`${artifact}/${folder}/${name}`);
      }
    }
  }
  return differing;
};
