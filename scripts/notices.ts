// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- build tooling run by plain Node, outside any Effect program.
//
// The license files of everything J3 Bots distributes: the server's archive
// and runtime (scripts/build-release.ts), the desktop packages
// (apps/desktop/scripts/afterPack.ts), J3 Link for Chrome
// (apps/chrome-link/vite.config.ts) and the Android app
// (scripts/android-licenses.ts). Each carries J3 Bots' own license and the
// notices of the third-party software in it, made from what its bundles hold
// (scripts/bundle-inputs.ts). A package with neither a declared license nor a
// license file fails the build.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { LicenseSection } from "../packages/client-runtime/src/licenses.ts";
import { installedFrom, recordsOf } from "./bundle-inputs.ts";
import { field, readJson, required, text } from "./json.ts";

const ROOT = NodePath.resolve(import.meta.dirname, "..");

/** The files of J3 Bots' own license, at the repository's root. */
const LICENSES = ["LICENSE", "APP-STORE-PERMISSION"] as const;

export const NOTICES = "THIRD_PARTY_NOTICES";

/** Every file a distribution carries its licenses in. */
export const LICENSE_FILES: ReadonlyArray<string> = [...LICENSES, NOTICES];

/** What the web client's folder and the Android app's assets hold for the Licenses page to read. */
export const READABLE_LICENSES = "licenses.json";

// ---------------------------------------------------------------------------
// The bundles, and what each holds.

/**
 * Rolldown, which builds every bundle but the phone's, writes its runtime
 * helpers into each. It ships inside `@voidzero-dev/vite-plus-core`, which
 * `vite-plus` installs under the name `vite`, and whose license file carries
 * Rolldown's notice among those of the tools it bundles.
 */
const ROLLDOWN = ["vite-plus", "vite"];

/**
 * Tailwind CSS resolves its own stylesheets (`@import "tailwindcss"`) and
 * writes its base styles into the web client's.
 */
const TAILWIND = ["tailwindcss"];

/**
 * Each bundle by the name its build records its inputs under: the folder it
 * is built in, and the packages whose text a compiler writes into it without
 * making it a module, so no bundler records them, each found through the
 * packages that install it.
 */
const BUNDLES = {
  server: { from: "apps/server", compiledIn: [ROLLDOWN] },
  web: { from: "apps/web", compiledIn: [TAILWIND, ROLLDOWN] },
  presence: { from: "apps/web", compiledIn: [TAILWIND, ROLLDOWN] },
  desktop: { from: "apps/desktop", compiledIn: [ROLLDOWN] },
  "chrome-link": { from: "apps/chrome-link", compiledIn: [ROLLDOWN] },
} as const satisfies Record<
  string,
  { readonly from: string; readonly compiledIn: ReadonlyArray<ReadonlyArray<string>> }
>;

export type Bundle = keyof typeof BUNDLES;

/** A file in a distribution, and where in the distribution its bundle is, as the notices say it. */
export interface Input {
  readonly file: string;
  readonly at: string;
}

const texts = (value: unknown): ReadonlyArray<string> =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];

/** The files the last build of `bundle` took in, and those a compiler wrote into it. */
export const bundled = (bundle: Bundle, at: string): ReadonlyArray<Input> => {
  const files: Array<string> = [];
  for (const record of recordsOf(bundle)) {
    const recorded = readJson(record);
    const root = required(text(recorded, "root"), `The build root in ${record}`);
    for (const id of [...texts(field(recorded, "modules")), ...texts(field(recorded, "assets"))]) {
      // A virtual module is the bundler's own glue, such as Vite's preload helper.
      if (id.startsWith("\0")) continue;
      const file = id.split("?")[0] ?? id;
      if (file === "") continue;
      // Another scheme than a file's (`data:`, `node:`); a Windows drive (`C:`) is a file's.
      if (!NodePath.isAbsolute(file) && /^[a-z][a-z0-9+.-]+:/i.test(file)) continue;
      files.push(NodePath.resolve(root, file));
    }
  }
  if (files.length === 0) {
    throw new Error(`No build of ${bundle} recorded what it holds. Build ${BUNDLES[bundle].from}.`);
  }
  const from = NodePath.join(ROOT, BUNDLES[bundle].from);
  for (const through of BUNDLES[bundle].compiledIn) {
    files.push(NodePath.join(through.reduce<string>(installedFrom, from), "package.json"));
  }
  return files.map((file) => ({ file, at }));
};

// ---------------------------------------------------------------------------
// The packages that hold those files.

interface Holder {
  readonly title: string;
  /** Each license or notice file, by its path in the package. */
  readonly files: ReadonlyMap<string, string>;
}

interface ThirdParty extends Holder {
  readonly license: string;
  /**
   * The files at the package's root, and in each folder between there and a
   * file of it the bundle holds. So a part under licenses of its own, as
   * pdf.js's image decoders and jSquash's codecs are, keeps them.
   */
  readonly files: Map<string, string>;
  /** Where it is in the distribution. */
  readonly at: Set<string>;
}

/**
 * A package's own license or notice; its notices of the software it holds
 * (`ThirdPartyNotices.txt`, `THIRD_PARTY_LICENSES.md`); or what one of its
 * files holds, in a file named for it (`utilsBundle.js.LICENSE`).
 */
const LICENSE_FILE =
  /^(licen[cs]e|copying|notice|third[-_]?party[-_]?(licen[cs]es|notices))([.\-_].*)?$|\.licen[cs]e(\.txt)?$/i;

/** Each folder looked at, and the package folder that holds it. */
const owners = new Map<string, string>();

/** The folder of the package that holds `file`: the nearest package.json with a name. */
const packageOf = (file: string): string => {
  const visited: Array<string> = [];
  let folder = NodePath.dirname(file);
  let owner = owners.get(folder);
  while (owner === undefined) {
    visited.push(folder);
    const manifest = NodePath.join(folder, "package.json");
    if (NodeFS.existsSync(manifest) && text(readJson(manifest), "name") !== undefined) {
      owner = folder;
      break;
    }
    const parent = NodePath.dirname(folder);
    if (parent === folder) throw new Error(`No package holds ${file}.`);
    folder = parent;
    owner = owners.get(folder);
  }
  for (const seen of visited) owners.set(seen, owner);
  return owner;
};

/** J3 Bots' own packages, under LICENSE: in this repository and not installed from a registry. */
const isFirstParty = (folder: string, name: string) => {
  const relative = NodePath.relative(ROOT, folder);
  return (
    !relative.startsWith("..") &&
    !relative.split(NodePath.sep).includes("node_modules") &&
    name.startsWith("@j3-bots/")
  );
};

/** The license a package declares: `license`, or the older `licenses` list. */
const declaredLicense = (manifest: unknown) => {
  const license = text(manifest, "license");
  if (license !== undefined) return license;
  const listed = field(manifest, "licenses");
  const types = Array.isArray(listed) ? listed.map((entry) => text(entry, "type")) : [];
  const names = types.filter((type): type is string => type !== undefined);
  return names.length > 0 ? names.join(" OR ") : undefined;
};

/** The license and notice files in `folder`, by their path from the package folder `owner`. */
const licenseFilesIn = (owner: string, folder: string, into: Map<string, string>) => {
  for (const entry of NodeFS.readdirSync(folder, { withFileTypes: true })) {
    if (!entry.isFile() || !LICENSE_FILE.test(entry.name)) continue;
    const path = NodePath.join(folder, entry.name);
    const name = NodePath.relative(owner, path).split(NodePath.sep).join("/");
    if (!into.has(name)) into.set(name, NodeFS.readFileSync(path, "utf8"));
  }
};

/**
 * The packages that hold `inputs`: the third-party ones, and the NOTICE of
 * each of J3 Bots' own that has one, for the code it adapted from others and
 * no package of theirs carries.
 */
const packagesOf = (inputs: ReadonlyArray<Input>) => {
  const adapted = new Map<string, Holder>();
  const found = new Map<string, ThirdParty>();
  for (const { at, file } of inputs) {
    const folder = packageOf(file);
    const manifest = readJson(NodePath.join(folder, "package.json"));
    const name = required(text(manifest, "name"), `The name in ${folder}/package.json`);
    if (isFirstParty(folder, name)) {
      const notice = NodePath.join(folder, "NOTICE");
      if (!adapted.has(name) && NodeFS.existsSync(notice)) {
        const from = NodePath.relative(ROOT, folder).split(NodePath.sep).join("/");
        adapted.set(name, {
          title: `Code J3 Bots adapted, in ${from}`,
          files: new Map([["NOTICE", NodeFS.readFileSync(notice, "utf8")]]),
        });
      }
      continue;
    }
    const key = `${name} ${text(manifest, "version") ?? "unversioned"}`;
    const known = found.get(key);
    const entry: ThirdParty = known ?? {
      title: key,
      license: declaredLicense(manifest) ?? "see its license file",
      files: new Map(),
      at: new Set(),
    };
    entry.at.add(at);
    if (known === undefined) {
      licenseFilesIn(folder, folder, entry.files);
      if (declaredLicense(manifest) === undefined && entry.files.size === 0) {
        throw new Error(`${key} (${folder}) declares no license and ships no license file.`);
      }
      found.set(key, entry);
    }
    // A license kept in a folder above the file, short of the package's own,
    // covers it too: jSquash's codecs keep theirs over the folders of each codec.
    for (let above = NodePath.dirname(file); above !== folder; above = NodePath.dirname(above)) {
      licenseFilesIn(folder, above, entry.files);
    }
  }
  const byTitle = (a: Holder, b: Holder) => a.title.localeCompare(b.title);
  return {
    adapted: [...adapted.values()].sort(byTitle),
    thirdParties: [...found.values()].sort(byTitle),
  };
};

// ---------------------------------------------------------------------------
// The notices.

const RULE = "=".repeat(78);
/** Short enough for a phone, whose Licenses page shows it. */
const THIN = "-".repeat(32);

/** `lead`, then each of `files` under its name. */
export const withFiles = (lead: ReadonlyArray<string>, files: Holder["files"]) =>
  [
    ...lead,
    ...[...files]
      .sort(([a], [b]) => a.localeCompare(b))
      .flatMap(([name, content]) => [THIN, `${name}:`, "", content.trimEnd(), ""]),
  ]
    .join("\n")
    .trimEnd();

/**
 * The notices of software no bundle records, kept in `folder`: its NOTICE,
 * which says what the software is, and the license files the NOTICE names.
 */
export const noticesIn = (title: string, folder: string): LicenseSection => {
  const files = new Map(
    NodeFS.readdirSync(folder)
      .filter((name) => name !== "NOTICE")
      .map((name) => [name, NodeFS.readFileSync(NodePath.join(folder, name), "utf8")] as const),
  );
  const notice = NodeFS.readFileSync(NodePath.join(folder, "NOTICE"), "utf8").trimEnd();
  return { title, text: withFiles([notice, ""], files) };
};

export interface Notices {
  /** How many third-party packages the bundles hold. */
  readonly packages: number;
  /** The content of THIRD_PARTY_NOTICES. */
  readonly text: string;
  /** The content of `READABLE_LICENSES`: J3 Bots' own license, then the same notices. */
  readonly readable: string;
}

/** The notices of the distribution `named`, such as "J3 Bots 1.0.0 for linux-x64". */
export const notices = (of: {
  readonly named: string;
  /** What the reader has: an archive, a folder, an app. */
  readonly holder: string;
  /** What its bundles hold (`bundled`). */
  readonly inputs: ReadonlyArray<Input>;
  /** The software no bundle records, and where the notices of a part that has its own are. */
  readonly others: ReadonlyArray<LicenseSection>;
}): Notices => {
  const { adapted, thirdParties } = packagesOf(of.inputs);
  const sections: ReadonlyArray<LicenseSection> = [
    ...of.others,
    ...adapted.map(({ files, title }) => ({
      title,
      text: [...files.values()].join("\n").trimEnd(),
    })),
    ...thirdParties.map((entry) => ({
      title: entry.title,
      text: withFiles(
        [
          `In ${[...entry.at].sort().join(" and ")}`,
          `License: ${entry.license}`,
          ...(entry.files.size === 0 ? ["(The package ships no license file.)"] : []),
        ],
        entry.files,
      ),
    })),
  ];
  const own = LICENSES.map((file) => ({
    title: `J3 Bots: ${file}`,
    text: NodeFS.readFileSync(NodePath.join(ROOT, file), "utf8").trimEnd(),
  }));
  return {
    packages: thirdParties.length,
    text: [
      `${of.named}: third-party notices`,
      "",
      "J3 Bots is licensed under the GNU Affero General Public License, version 3",
      "or later (LICENSE), with an additional permission for app stores",
      `(APP-STORE-PERMISSION). This ${of.holder} also holds the third-party software below,`,
      "each under its own license. Each entry names the software, where it is, the",
      "license it declares, and the license and notice files it ships, as it ships",
      "them.",
      "",
      ...sections.flatMap(({ text: body, title }) => [RULE, title, body, ""]),
    ].join("\n"),
    readable: `${JSON.stringify({ sections: [...own, ...sections] })}\n`,
  };
};

/** Writes J3 Bots' license files and `text`, the third-party notices, into `folder`. */
export const writeLicenses = (folder: string, text: string) => {
  for (const file of LICENSES) {
    NodeFS.copyFileSync(NodePath.join(ROOT, file), NodePath.join(folder, file));
  }
  NodeFS.writeFileSync(NodePath.join(folder, NOTICES), text);
};
