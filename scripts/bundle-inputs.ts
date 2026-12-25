// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- build tooling that runs in the bundler's Node process, outside any Effect program.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { Plugin } from "vite-plus";

/**
 * Where each build writes what went into it, as `<name>-<n>.json`, one file
 * per output written, beside no output, so nothing that ships holds one. The
 * third-party notices are made from it (scripts/notices.ts).
 */
const BUNDLE_INPUTS = NodePath.resolve(import.meta.dirname, "../dist/bundle-inputs");

/** One output of one build: what went into it, as the bundler names it. */
interface BundleInputs {
  /** The folder the build ran in, against which a relative name resolves. */
  readonly root: string;
  /** Each module in a chunk: an absolute path, perhaps with a query, or a virtual id. */
  readonly modules: ReadonlyArray<string>;
  /** Each file an asset was emitted from, such as a font a stylesheet names. */
  readonly assets: ReadonlyArray<string>;
}

// How many outputs each name has written, across every instance of the
// plugin: a web worker's build has its own, and its outputs count on.
const written = new Map<string, number>();

/** Writes `inputs` as the next output of `name`. The first of a build replaces those of the build before. */
const record = (name: string, inputs: BundleInputs) => {
  const outputs = (written.get(name) ?? 0) + 1;
  written.set(name, outputs);
  NodeFS.mkdirSync(BUNDLE_INPUTS, { recursive: true });
  if (outputs === 1) {
    for (const file of recordsOf(name)) NodeFS.rmSync(file);
  }
  NodeFS.writeFileSync(
    NodePath.join(BUNDLE_INPUTS, `${name}-${outputs}.json`),
    `${JSON.stringify(inputs, null, 2)}\n`,
  );
};

/** The files the last build of `name` wrote. */
export const recordsOf = (name: string): ReadonlyArray<string> =>
  NodeFS.existsSync(BUNDLE_INPUTS)
    ? NodeFS.readdirSync(BUNDLE_INPUTS)
        .filter(
          (file) => file.startsWith(`${name}-`) && /^\d+\.json$/.test(file.slice(name.length + 1)),
        )
        .sort()
        .map((file) => NodePath.join(BUNDLE_INPUTS, file))
    : [];

/**
 * Records every module and asset that reached the output, after the bundler
 * has shaken out what nothing uses. Works in Vite and in tsdown, both on
 * Rolldown.
 */
export function bundleInputs(name: string): Plugin {
  return {
    name: "j3-bots:bundle-inputs",
    generateBundle(_, bundle) {
      const modules = new Set<string>();
      const assets = new Set<string>();
      for (const output of Object.values(bundle)) {
        if (output.type === "chunk") for (const id of output.moduleIds) modules.add(id);
        else for (const file of output.originalFileNames) assets.add(file);
      }
      record(name, {
        root: process.cwd(),
        modules: [...modules].sort(),
        assets: [...assets].sort(),
      });
    },
  };
}

/** The folder, links resolved, of package `name` as Node finds it from `folder`. */
export const installedFrom = (folder: string, name: string): string => {
  for (let at = folder; ; at = NodePath.dirname(at)) {
    const candidate = NodePath.join(at, "node_modules", name);
    if (NodeFS.existsSync(NodePath.join(candidate, "package.json"))) {
      return NodeFS.realpathSync(candidate);
    }
    if (NodePath.dirname(at) === at) throw new Error(`${name} is not installed for ${folder}.`);
  }
};

/**
 * Records `packages`, which a build carries beside its bundle by a copy of its
 * own, as inputs of `name`, so the notices hold them.
 */
export function copiedPackages(name: string, packages: ReadonlyArray<string>): Plugin {
  return {
    name: "j3-bots:copied-packages",
    generateBundle() {
      const root = process.cwd();
      record(name, {
        root,
        modules: [],
        assets: packages
          .map((each) => NodePath.join(installedFrom(root, each), "package.json"))
          .sort(),
      });
    },
  };
}

/** Whether a package's manifest names packages it needs at run time. */
const needsPackages = (manifest: unknown) =>
  typeof manifest === "object" &&
  manifest !== null &&
  "dependencies" in manifest &&
  typeof manifest.dependencies === "object" &&
  manifest.dependencies !== null &&
  Object.keys(manifest.dependencies).length > 0;

/**
 * Carries `packages`, which the build leaves out of its bundle, beside its
 * output as installed packages: each one's folder, as installed for the
 * build, copied to `node_modules/<package>` in the output folder, where Node
 * finds it from the bundle. For a package that reads its own files at run
 * time, from beside its modules, which a bundle would leave behind. Each must
 * need no package of its own. Each is recorded as an input of `name`, so the
 * third-party notices hold it.
 */
export function carriedPackages(name: string, packages: ReadonlyArray<string>): Plugin {
  return {
    name: "j3-bots:carried-packages",
    writeBundle(output) {
      const into = output.dir;
      if (into === undefined) return this.error("Carried packages need an output folder.");
      const root = process.cwd();
      const manifests: Array<string> = [];
      for (const each of packages) {
        const from = installedFrom(root, each);
        const manifest: unknown = JSON.parse(
          NodeFS.readFileSync(NodePath.join(from, "package.json"), "utf8"),
        );
        if (needsPackages(manifest)) {
          return this.error(`${each} needs packages of its own, which are not carried with it.`);
        }
        // A package manager may leave an empty node_modules in a package with no dependencies.
        const own = NodePath.join(from, "node_modules");
        NodeFS.cpSync(from, NodePath.join(into, "node_modules", each), {
          recursive: true,
          dereference: true,
          filter: (source) => source !== own,
        });
        manifests.push(NodePath.join(from, "package.json"));
      }
      record(name, { root, modules: [], assets: manifests.sort() });
    },
  };
}
