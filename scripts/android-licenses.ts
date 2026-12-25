// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off globalConsole:off -- a build script run by plain Node, outside any Effect program.
//
// Writes the Android app's license files into <out>, which the release build
// takes as assets of the APK (apps/mobile/plugins/licenses.gradle):
//
//   node scripts/android-licenses.ts <the bundle's source map> <libraries.json> <out>
//
// The map names each module Metro bundled. libraries.json is what Gradle knows
// of the native side: the libraries from Maven, with the license their POM
// declares and the license files their archive holds, and the folders of the
// native modules from npm.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import type { LicenseSection } from "../packages/client-runtime/src/licenses.ts";
import { installedFrom } from "./bundle-inputs.ts";
import { field, readJson, required, text } from "./json.ts";
import {
  type Input,
  READABLE_LICENSES,
  notices,
  noticesIn,
  withFiles,
  writeLicenses,
} from "./notices.ts";

const ROOT = NodePath.resolve(import.meta.dirname, "..");
const MOBILE = NodePath.join(ROOT, "apps", "mobile");
const FONTS = NodePath.join(ROOT, "packages", "design-tokens", "fonts");
const OWN_NOTICES = NodePath.join(MOBILE, "notices");

const list = (value: unknown, what: string): ReadonlyArray<unknown> => {
  if (!Array.isArray(value)) throw new Error(`${what} is not a list.`);
  return value;
};

/** The files of the modules in the bundle, which the map names from the repository's folder: `/apps/…`. */
const bundledModules = (file: string): ReadonlyArray<string> =>
  list(field(readJson(file), "sources"), `The sources of ${file}`).flatMap((source) =>
    // Metro's own glue, such as `\0polyfill:external-require`, is no file.
    typeof source === "string" && source.startsWith("/") ? [NodePath.join(ROOT, source)] : [],
  );

/**
 * The licenses a library may name without their text: the Apache License,
 * which the notices hold once, and Google's terms, which are a page of its
 * site. Any other asks that its own text, which names who wrote the library,
 * comes with it.
 */
const TEXT_ELSEWHERE = /^(The )?Apache|^Android Software Development Kit|^ML Kit Terms/i;

/** A library from Maven. */
const librarySection = (library: unknown): LicenseSection => {
  const name = required(text(library, "name"), "A library's name");
  const title = `${name} ${required(text(library, "version"), `The version of ${name}`)}`;
  const declared = list(field(library, "licenses"), `The licenses of ${title}`).map((license) =>
    [text(license, "name"), text(license, "url")].filter(Boolean).join(", "),
  );
  const held = field(library, "files");
  const files = new Map(
    Object.keys(typeof held === "object" && held !== null ? held : {}).map(
      (file) => [file, required(text(held, file), `${file} in ${title}`)] as const,
    ),
  );
  if (
    files.size === 0 &&
    !(declared.length > 0 && declared.every((each) => TEXT_ELSEWHERE.test(each)))
  ) {
    const kept = NodePath.join(OWN_NOTICES, "maven", `${name.split(":")[0]}.txt`);
    if (!NodeFS.existsSync(kept)) {
      const license = declared.join("; ") || "no license";
      throw new Error(
        `${title} declares ${license} and ships no license file. Put its text in ${kept}.`,
      );
    }
    files.set("LICENSE", NodeFS.readFileSync(kept, "utf8"));
  }
  const license = declared.length === 0 ? "see its license file" : declared.join("; ");
  return { title, text: withFiles(["In classes.dex or lib/", `License: ${license}`], files) };
};

const [map, libraries, out] = NodeUtil.parseArgs({ allowPositionals: true }).positionals;
if (map === undefined || libraries === undefined || out === undefined) {
  throw new Error("Name the bundle's source map, the libraries' file and the output folder.");
}
const native = readJson(libraries);
const at =
  (place: string) =>
  (file: string): Input => ({ file, at: place });
const maven = list(field(native, "libraries"), "libraries")
  .map(librarySection)
  .sort((a, b) => a.title.localeCompare(b.title));
const projects = list(field(native, "projects"), "projects").map((folder) => {
  if (typeof folder !== "string") throw new Error("A native module's folder is not a path.");
  return NodePath.join(folder, "package.json");
});
const version = required(
  text(readJson(NodePath.join(MOBILE, "package.json")), "version"),
  "The version in apps/mobile/package.json",
);
const held = notices({
  named: `J3 Bots ${version} for Android`,
  holder: "app",
  inputs: [
    ...bundledModules(map).map(at("assets/index.android.bundle")),
    // Uniwind compiles Tailwind CSS's own stylesheet into the bundle.
    at("assets/index.android.bundle")(
      NodePath.join(installedFrom(MOBILE, "tailwindcss"), "package.json"),
    ),
    ...projects.map(at("classes.dex or lib/")),
    at("res/")(NodePath.join(FONTS, "package.json")),
  ],
  others: [
    noticesIn("React Native's C++ libraries", NodePath.join(OWN_NOTICES, "react-native")),
    {
      title: "Apache License 2.0",
      text: `The license many of the libraries below name.\n\n${NodeFS.readFileSync(NodePath.join(OWN_NOTICES, "apache-2.0.txt"), "utf8").trimEnd()}`,
    },
    ...maven,
  ],
});
NodeFS.mkdirSync(out, { recursive: true });
writeLicenses(out, held.text);
NodeFS.writeFileSync(NodePath.join(out, READABLE_LICENSES), held.readable);
console.log(
  `Licenses of ${held.packages} packages and ${maven.length} Android libraries in ${out}`,
);
