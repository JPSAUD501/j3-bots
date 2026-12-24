// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- a test of build scripts, run on files in a scratch folder.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { build } from "vite-plus";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { ARTIFACTS, mergeSymbols, stageSymbols } from "./symbols.ts";

// What a release keeps of its bundles' source maps, and the script that reads
// a stack with them, on small bundles in scratch checkouts.

const SYMBOLICATE = NodePath.join(import.meta.dirname, "symbolicate.ts");

const scratch: Array<string> = [];
afterEach(() => {
  for (const folder of scratch.splice(0)) NodeFS.rmSync(folder, { recursive: true, force: true });
});

/** A scratch folder that holds `files`. */
const folderWith = (files: Readonly<Record<string, string>> = {}) => {
  const folder = NodeFS.realpathSync(
    NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "j3-symbols-test-")),
  );
  scratch.push(folder);
  for (const [name, text] of Object.entries(files)) {
    const file = NodePath.join(folder, name);
    NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
    NodeFS.writeFileSync(file, text);
  }
  return folder;
};

const symbolicate = (symbols: string, input: string) =>
  NodeChildProcess.spawnSync(process.execPath, [SYMBOLICATE, symbols], {
    encoding: "utf8",
    input,
  });

describe("symbolicate", () => {
  it("names the function, the file and the line of each frame of a minified bundle's stack", async () => {
    const root = folderWith({
      "apps/server/src/bin.ts": [
        'import { Boiler } from "../../../packages/heat/src/boiler.ts";',
        "",
        "const wrap = (run: () => void) => run;",
        "const start = wrap(() => {",
        "  const valve = { onOpen: () => {} };",
        "  valve.onOpen = () => new Boiler(90).check();",
        "  valve.onOpen();",
        "});",
        "start();",
      ].join("\n"),
      "packages/heat/src/boiler.ts": [
        "export class Boiler {",
        "  readonly #degrees: number;",
        "  constructor(degrees: number) {",
        "    this.#degrees = degrees;",
        "  }",
        "  check(): void {",
        '    if (this.#degrees > 80) throw new Error("too hot");',
        "  }",
        "}",
      ].join("\n"),
    });
    await build({
      root,
      configFile: false,
      logLevel: "silent",
      build: {
        outDir: "apps/server/dist",
        minify: true,
        sourcemap: "hidden",
        lib: { entry: "apps/server/src/bin.ts", formats: ["es"], fileName: () => "bin.mjs" },
      },
    });
    const symbols = NodePath.join(root, "dist", "symbols");
    stageSymbols("server", root, symbols);
    const bundle = NodePath.join(root, "apps", "server", "dist", "bin.mjs");
    const { stderr } = NodeChildProcess.spawnSync(process.execPath, [bundle], { encoding: "utf8" });
    // As an installed release has it: another folder, with a space in its path.
    const stack = stderr.replaceAll(NodePath.dirname(bundle), "/opt/J3 Bots/resources/server");

    // In a log of JSON the same frames are on one line, here after a long unbroken value.
    const log = JSON.stringify({ body: "iVBORw0KGgo/".repeat(20_000), stack });

    const { stdout } = symbolicate(symbols, `${stack}\n${log}`);
    expect(stdout).toMatch(
      /Error: too hot\n +at Boiler\.check \(packages\/heat\/src\/boiler\.ts:7:\d+\)\n/,
    );
    expect(stdout).toMatch(/\n +at valve\.onOpen \(apps\/server\/src\/bin\.ts:6:\d+\)\n/);
    expect(stdout).toMatch(/\n +at start \(apps\/server\/src\/bin\.ts:7:\d+\)\n/);
    // At the top of a module, in no function; and a frame that is not in a bundle stays.
    expect(stdout).toMatch(/\n +at apps\/server\/src\/bin\.ts:9:\d+\n/);
    expect(stdout).toContain("(node:internal/modules/");
    expect(stdout).toMatch(
      /too hot\\n +at Boiler\.check \(packages\/heat\/src\/boiler\.ts:7:\d+\)\\n +at valve/,
    );
  });

  it("reads the Android bundle: columns from 0, and functions of sources in Flow", () => {
    const symbols = folderWith({
      // Offset 0 is the first line of the source, offset 5 the second, which `run` begins on.
      "android/index.android.bundle.map": JSON.stringify({
        version: 3,
        names: [],
        sources: ["node_modules/react-native/index.js"],
        sourcesContent: ["// @flow\nfunction run(tag: ?number) { throw tag; }"],
        mappings: "AAAA,KACA",
        x_facebook_sources: [[{ names: ["<global>", "run"], mappings: "AAA;ACC" }]],
      }),
    });
    const { stdout } = symbolicate(
      symbols,
      "    at r (address at index.android.bundle:1:5)\nandroid/index.android.bundle:1:4\n",
    );
    expect(stdout).toBe(
      "    at run (node_modules/react-native/index.js:2:1)\nandroid/index.android.bundle:1:4 -> node_modules/react-native/index.js:1:1\n",
    );
  });
});

describe("the symbols of several builds", () => {
  const BUILT = [
    "apps/server/dist/bin.mjs.map",
    "apps/web/dist/assets/index-B1.js.map",
    "apps/desktop/dist/main.mjs.map",
    "apps/mobile/android/app/build/generated/sourcemaps/react/release/index.android.bundle.map",
  ];

  /** What the build `name` stages whose every bundle was made from `source`, reached as `path`. */
  const staged = (name: string, path: string, source: string) => {
    const root = folderWith(
      Object.fromEntries(
        BUILT.map((file) => [
          file,
          JSON.stringify({
            version: 3,
            names: [source],
            sources: [`${"../".repeat(file.split("/").length - 1)}${path}`],
            sourcesContent: [source],
            mappings: "AAAA",
          }),
        ]),
      ),
    );
    const out = NodePath.join(root, `symbols-${name}`);
    for (const artifact of ARTIFACTS) stageSymbols(artifact, root, out);
    return out;
  };

  it("are one when only the system they were built on differs, and are both kept when a bundle does", () => {
    const linux = staged(
      "linux",
      "node_modules/.pnpm/effect@4.2.0_patch_hash=ec68d94094a1/node_modules/effect/a.js",
      "a(\n);",
    );
    const windows = staged(
      "windows",
      "node_modules/.pnpm/effect@4.2.0_7ad7891c/node_modules/effect/a.js",
      "a(\r\n);",
    );
    const out = NodePath.join(folderWith(), "symbols");
    expect(mergeSymbols([linux, windows], out)).toEqual([]);
    const map: unknown = JSON.parse(
      NodeFS.readFileSync(NodePath.join(out, "server", "bin.mjs.map"), "utf8"),
    );
    expect(map).toMatchObject({
      sources: ["node_modules/effect/a.js"],
      sourcesContent: ["a(\n);"],
    });

    const mac = staged("mac", "packages/a.ts", "b();");
    const both = NodePath.join(folderWith(), "symbols");
    expect(mergeSymbols([linux, mac, windows], both)).toContain("server/mac/bin.mjs.map");
    expect(symbolicate(both, "server/bin.mjs:1:1\n").stdout).toBe(
      "server/bin.mjs:1:1 -> node_modules/effect/a.js:1:1 or packages/a.ts:1:1 in the build of mac\n",
    );
  });
});
