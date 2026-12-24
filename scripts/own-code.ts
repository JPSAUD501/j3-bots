// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- build tooling run by plain Node, outside any Effect program.
//
// What J3 Bots' server may name in an error report beside its own files
// (apps/server/src/telemetry/OwnCode.ts): the tags the source gives errors,
// and the desktop app's bundles, which another build makes. They are read
// from the source at build time, so no list is kept by hand, and a tag made
// from anything but a literal is never one of them.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { parseSync, type Plugin, Visitor } from "vite-plus";

/** The names Effect's classes of tagged errors are made by. */
const MAKERS: ReadonlySet<string> = new Set(["TaggedError", "TaggedErrorClass"]);

/** What a type may read as (`TelemetryErrorType`), which leaves out the identifiers of schemas. */
const TAG = /^[A-Za-z][A-Za-z0-9]{0,63}$/;

/**
 * The tags of the errors `code` declares, as `Schema.TaggedError<Self>()("Tag", …)`,
 * `Schema.TaggedError("identifier")("Tag", …)` or `Data.TaggedError("Tag")`.
 */
const taggedErrorsIn = (file: string, code: string): ReadonlyArray<string> => {
  if (!code.includes("TaggedError")) return [];
  const tags: Array<string> = [];
  new Visitor({
    CallExpression({ callee, arguments: [tag] }) {
      const maker = callee.type === "CallExpression" ? callee.callee : callee;
      const name =
        maker.type === "Identifier"
          ? maker.name
          : maker.type === "MemberExpression" && maker.property.type === "Identifier"
            ? maker.property.name
            : undefined;
      if (name === undefined || !MAKERS.has(name)) return;
      if (tag?.type === "Literal" && typeof tag.value === "string" && TAG.test(tag.value)) {
        tags.push(tag.value);
      }
    },
  }).visit(parseSync(file, code).program);
  return tags;
};

const SOURCE = /\.tsx?$/;
const TEST = /\.test\.tsx?$/;
/** A module of a dependency, as the bundler names it on any system. */
const DEPENDENCY = /[\\/]node_modules[\\/].*\.[cm]?js$/;

/** The source files of every app and package of the workspace at `root`. */
const sourceFiles = (root: string): ReadonlyArray<string> =>
  ["apps", "packages"].flatMap((kind) =>
    NodeFS.readdirSync(NodePath.join(root, kind)).flatMap((name) => {
      const source = NodePath.join(root, kind, name, "src");
      if (!NodeFS.existsSync(source)) return [];
      return NodeFS.readdirSync(source, { recursive: true, encoding: "utf8" })
        .filter((file) => SOURCE.test(file) && !TEST.test(file))
        .map((file) => NodePath.join(source, file));
    }),
  );

/**
 * The names the desktop app's bundles can have: its build calls each by the
 * module it begins with, up to its first dot, with no hash after it
 * (apps/desktop/vite.config.ts).
 */
const desktopBundles = (root: string, files: ReadonlyArray<string>): ReadonlyArray<string> => {
  const bundled = [NodePath.join(root, "apps", "desktop"), NodePath.join(root, "packages")];
  const names = files
    .filter((file) => bundled.some((folder) => file.startsWith(folder + NodePath.sep)))
    .map((file) => NodePath.basename(file).replace(/\..*$/, ""));
  return [...new Set(names)].sort();
};

/**
 * Writes `fileName` beside the bundle: every tag of an error in the
 * workspace, whose clients report theirs to the server too, and in the
 * dependencies this bundle holds, which are Effect's; and the names of the
 * desktop app's bundles.
 */
export const ownCode = (root: string, fileName: string): Plugin => {
  const tags = new Set<string>();
  let files: ReadonlyArray<string> = [];
  return {
    name: "j3-bots:own-code",
    buildStart() {
      files = sourceFiles(root);
      for (const file of files) {
        for (const tag of taggedErrorsIn(file, NodeFS.readFileSync(file, "utf8"))) tags.add(tag);
      }
    },
    transform(code, id) {
      const [file = id] = id.split("?");
      if (!DEPENDENCY.test(file)) return;
      for (const tag of taggedErrorsIn(file, code)) tags.add(tag);
    },
    generateBundle() {
      this.emitFile({
        type: "asset",
        fileName,
        source: `${JSON.stringify({
          errorTypes: [...tags].sort(),
          desktopBundles: desktopBundles(root, files),
        })}\n`,
      });
    },
  };
};
