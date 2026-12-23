// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off globalConsole:off -- a check run by plain Node, outside any Effect program.
//
// Fails when a link inside the repository leads nowhere: a relative link in a
// Markdown file, a file under docs/ that code or a workflow names, or an
// address of a file on this repository's main branch. A link's file and its
// heading must both exist. A comment that cites another project's docs puts the
// project in front, as in `electron/docs/api/window-open.md`, and is left alone.
//
//   node scripts/check-docs.ts [folder of a checkout]
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const root = NodePath.resolve(process.argv[2] ?? NodePath.join(import.meta.dirname, ".."));

// Upstream source, the bots' prompts, whose links are examples for a bot, and
// this check's own test, whose links are broken on purpose.
const SKIPPED = [
  "packages/engine-t3/vendor/",
  "packages/prompts/src/templates/",
  "packages/prompts/src/skills/",
  "scripts/check-docs.test.ts",
];
const CODE = /\.(?:[cm]?[jt]sx?|kt|java|sh|nsh|ya?ml|jsonc?|html|css)$/;

const files = NodeChildProcess.execFileSync(
  "git",
  ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
  { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
)
  .split("\0")
  .filter((file) => file !== "" && NodeFS.existsSync(NodePath.join(root, file)));

// What a link may name: every file, and every folder that holds one. Git's own
// spelling, so a wrong letter case fails here as it does on GitHub.
const paths = new Set(["."]);
for (const file of files) {
  for (let path = file; path !== "."; path = NodePath.posix.dirname(path)) paths.add(path);
}

const read = (file: string) => NodeFS.readFileSync(NodePath.join(root, file), "utf8");
const blank = (text: string) => text.replaceAll(/[^\n]/g, " ");

/** A Markdown file without its fenced code, each line where it was. */
const withoutFences = (text: string) =>
  text.replaceAll(/^[ \t]*(`{3,}|~{3,})[^\n]*\n[^]*?(?:^[ \t]*\1[`~]*[ \t]*$|$(?![^]))/gm, blank);

/** The anchors GitHub gives a Markdown file: a slug per heading, and any id written in HTML. */
const anchorsOf = (file: string) => {
  const text = withoutFences(read(file));
  const anchors = new Set(
    [...text.matchAll(/<\w+[^>]*?\s(?:id|name)="([^"]+)"/g)].map(([, id = ""]) => id),
  );
  const seen = new Map<string, number>();
  for (const [, heading = ""] of text.matchAll(/^#{1,6}[ \t]+(.+?)[ \t#]*$/gm)) {
    const slug = heading
      .replaceAll(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .toLowerCase()
      .replaceAll(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "")
      .replaceAll(" ", "-");
    const times = seen.get(slug) ?? 0;
    seen.set(slug, times + 1);
    anchors.add(times === 0 ? slug : `${slug}-${times}`);
  }
  return anchors;
};

const anchors = new Map<string, ReadonlySet<string>>();
const hasAnchor = (file: string, anchor: string) => {
  const known = anchors.get(file) ?? anchorsOf(file);
  anchors.set(file, known);
  return known.has(anchor);
};

/** `text` with its percent escapes read, or nothing when one of them is malformed. */
const decoded = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return undefined;
  }
};

let broken = 0;
/** Reports `link`, found at `index` of `text`, unless it leads from the folder `from` to a file and heading that exist. */
const check = (file: string, text: string, index: number, from: string, link: string) => {
  const [target, anchor] = link.split("#").map(decoded);
  const path =
    target === "" ? file : NodePath.posix.join(target?.startsWith("/") ? "." : from, target ?? "");
  const known = path.replace(/^\/|\/$/g, "");
  const problem =
    target === undefined || (anchor === undefined && link.includes("#"))
      ? "a malformed % escape"
      : !paths.has(known)
        ? "no such file"
        : anchor && known.endsWith(".md") && !hasAnchor(known, anchor)
          ? "no such heading"
          : undefined;
  if (problem === undefined) return;
  broken += 1;
  console.error(`${file}:${text.slice(0, index).split("\n").length}: ${problem}: ${link}`);
};

const ON_MAIN =
  /(?:github\.com\/JPSAUD501\/j3-bots\/(?:blob|tree)|raw\.githubusercontent\.com\/JPSAUD501\/j3-bots)\/main\/([\w./-]*[\w/-](?:#[\w-]+)?)/g;
// A whole file name, from the root or relative to the file that names it, and
// not a folder named docs inside another path or address.
const DOCS_PATH = /(?<![\w./@-])(?:\.{1,2}\/)*docs\/[\w./-]*\.[a-z]\w*(?:#[\w-]+)?/g;

for (const file of files) {
  if (SKIPPED.some((path) => file.startsWith(path))) continue;
  const markdown = file.endsWith(".md");
  if (!markdown && !CODE.test(file)) continue;
  const text = read(file);
  for (const { index, 1: link = "" } of text.matchAll(ON_MAIN)) {
    check(file, text, index, ".", link);
  }
  if (!markdown) {
    for (const { index, 0: link } of text.matchAll(DOCS_PATH)) {
      check(file, text, index, link.startsWith(".") ? NodePath.posix.dirname(file) : ".", link);
    }
    continue;
  }
  const prose = withoutFences(text).replaceAll(
    /(?<!`)(`+)(?!`)(?:(?!\n[ \t]*\n)[^])*?(?<!`)\1(?!`)/g,
    blank,
  );
  const links = [
    ...prose.matchAll(/\]\(\s*<?([^\s<>()]+)/g),
    ...prose.matchAll(/^[ \t]*\[(?!\^)[^\]]+\]:[ \t]*<?([^\s<>]+)/gm),
    ...prose.matchAll(/<\w+[^>]*?\s(?:href|src|srcset)="([^\s"]+)/g),
  ];
  for (const { index, 1: link = "" } of links) {
    if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(link)) continue;
    check(file, text, index, NodePath.posix.dirname(file), link);
  }
}

if (broken > 0) {
  console.error(`${broken} broken ${broken === 1 ? "link" : "links"}.`);
  process.exit(1);
}
