// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- a test of a script, run on plain git in a scratch folder.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";

// scripts/check-docs.ts, the CI step that refuses a link to a page or a
// heading that is not there, run on throwaway repositories.

const SCRIPT = NodePath.join(import.meta.dirname, "check-docs.ts");

const scratch: Array<string> = [];
afterEach(() => {
  for (const folder of scratch.splice(0)) NodeFS.rmSync(folder, { recursive: true, force: true });
});

const check = (files: Readonly<Record<string, string>>) => {
  const folder = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "j3-docs-"));
  scratch.push(folder);
  NodeChildProcess.execFileSync("git", ["init", "--quiet"], { cwd: folder });
  for (const [file, text] of Object.entries(files)) {
    const path = NodePath.join(folder, file);
    NodeFS.mkdirSync(NodePath.dirname(path), { recursive: true });
    NodeFS.writeFileSync(path, text);
  }
  return NodeChildProcess.spawnSync(process.execPath, [SCRIPT, folder], { encoding: "utf8" });
};

const GUIDE = [
  "# Guide",
  "## What's `new`, and why?",
  "## Twice",
  "```sh",
  "# not a heading",
  "```",
  "## Twice",
].join("\n");

describe("check-docs.ts", () => {
  it("follows links as GitHub does, and leaves examples and other sites alone", () => {
    const result = check({
      "docs/guide.md": GUIDE,
      "docs/index.md": [
        "[a](guide.md#whats-new-and-why) [b](./guide.md#twice-1) [c](#here) [d](../src/) [`e`](/docs/guide.md)",
        "## Here",
        "`[in code](nowhere.md)` [elsewhere](https://example.com/nowhere.md)",
        "```md",
        "[in a fence](nowhere.md)",
        "```",
        "A claim.[^1]",
        "",
        "[^1]: Footnote text",
      ].join("\n"),
      "src/a.ts":
        "// See docs/guide.md#twice and ../docs/guide.md. Not electron/docs/nowhere.md.\n",
    });

    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
  });

  it("refuses a missing file and a missing heading, and says where each is", () => {
    const result = check({
      "docs/guide.md": GUIDE,
      "docs/index.md": "# Index\n\n[a](gone.md)\n[b](guide.md#not-a-heading)\n[c](100%.md)\n",
      "src/a.ts": [
        "// See docs/gone.md and ../docs/moved.md.",
        'const HELP = "https://github.com/JPSAUD501/j3-bots/blob/main/docs/guide.md#gone";',
      ].join("\n"),
    });

    expect(result.status).toBe(1);
    expect(result.stderr.trim().split("\n")).toEqual([
      "docs/index.md:3: no such file: gone.md",
      "docs/index.md:4: no such heading: guide.md#not-a-heading",
      "docs/index.md:5: a malformed % escape: 100%.md",
      "src/a.ts:2: no such heading: docs/guide.md#gone",
      "src/a.ts:1: no such file: docs/gone.md",
      "src/a.ts:1: no such file: ../docs/moved.md",
      "6 broken links.",
    ]);
  });
});
