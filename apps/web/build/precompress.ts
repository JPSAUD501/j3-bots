// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- build tooling that runs in Vite's Node process, outside any Effect program.
import * as NodeFS from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import * as NodeZlib from "node:zlib";
import type { Plugin } from "vite-plus";

const brotli = NodeUtil.promisify(NodeZlib.brotliCompress);
const gzip = NodeUtil.promisify(NodeZlib.gzip);

/** The files a browser loads that compress: code, styles, pages and the manifest. */
const COMPRESSIBLE = new Set([".js", ".mjs", ".css", ".html", ".json", ".webmanifest", ".svg"]);

/** Smaller files go as they are: a few hundred bytes save less than a header costs. */
const SMALLEST = 1_024;

/** Every file under `folder`, but the build's own records (`.vite`). */
const filesIn = async (folder: string): Promise<ReadonlyArray<string>> =>
  (await NodeFS.readdir(folder, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => NodePath.join(entry.parentPath, entry.name))
    .filter((file) => !NodePath.relative(folder, file).startsWith(".vite"));

/** Writes `bytes` beside `file` under `suffix`, when they are smaller than the file. */
const storeIfSmaller = async (file: string, size: number, suffix: string, bytes: Uint8Array) => {
  if (bytes.length < size) await NodeFS.writeFile(`${file}${suffix}`, bytes);
};

/**
 * Stores each text file of the build compressed beside it, Brotli at its
 * best quality as `.br` and gzip at its best level as `.gz`, which the
 * server sends as they are (apps/server/src/web/WebClient.ts). Compressing
 * once here, slowly and well, replaces compressing on every request on the
 * server's computer, which can be a Raspberry Pi.
 */
export function precompress(): Plugin {
  let folder = "";
  return {
    name: "j3-bots:precompress",
    apply: "build",
    enforce: "post",
    configResolved: (config) => {
      folder = NodePath.resolve(config.root, config.build.outDir);
    },
    writeBundle: {
      // After every other plugin has written its files.
      order: "post",
      sequential: true,
      handler: async () => {
        const files = (await filesIn(folder)).filter((file) =>
          COMPRESSIBLE.has(NodePath.extname(file)),
        );
        await Promise.all(
          files.map(async (file) => {
            const bytes = await NodeFS.readFile(file);
            if (bytes.length < SMALLEST) return;
            const [br, gz] = await Promise.all([
              brotli(bytes, {
                params: {
                  [NodeZlib.constants.BROTLI_PARAM_QUALITY]: NodeZlib.constants.BROTLI_MAX_QUALITY,
                  [NodeZlib.constants.BROTLI_PARAM_SIZE_HINT]: bytes.length,
                },
              }),
              gzip(bytes, { level: NodeZlib.constants.Z_BEST_COMPRESSION }),
            ]);
            await Promise.all([
              storeIfSmaller(file, bytes.length, ".br", br),
              storeIfSmaller(file, bytes.length, ".gz", gz),
            ]);
          }),
        );
      },
    },
  };
}
