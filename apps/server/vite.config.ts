// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- tsdown reads the copy source as a path when it loads this config.
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import { RELEASE_NOTES } from "@j3-bots/i18n/release-notes/catalog";
import { releaseText } from "@j3-bots/i18n/release-notes/markdown";
import { defineConfig, type Plugin } from "vite-plus";
import { PLAYWRIGHT, bundleInputs, carriedPackages } from "../../scripts/bundle-inputs.ts";
import { ownCode } from "../../scripts/own-code.ts";
import { BUNDLED_CODECS, CODEC_FILES } from "./src/attachments/previews/wasm.ts";
import { OWN_CODE_FILE } from "./src/telemetry/ownCodeFile.ts";
import packageJson from "./package.json" with { type: "json" };

// The production build (`vp pack`, tsdown), after T3 Code's: one ESM file per
// entry with every dependency bundled in but those in CARRIED, so `dist/`
// runs on Node with only the `node_modules` it holds itself. SQLite is Node's
// own. Tests use the root configuration.

/**
 * `@j3-bots/prompts` reads its templates from `./templates/` and its skills
 * from `./skills/`, next to its own module. Bundled, that module is a chunk
 * directly in `dist/`, so they go to `dist/templates/` and `dist/skills/`.
 * tsdown matches the source as a glob, whose separator is `/` on every
 * system: on Windows a `\` would escape the next character.
 */
const promptFiles = (folder: string) =>
  NodePath.join(import.meta.dirname, "../../packages/prompts/src", folder)
    .split(NodePath.sep)
    .join("/") + "/*.md";

/**
 * The release this build is, for the `j3-app` skill a bot reads: the version
 * in `package.json`, which the release workflow sets from the tag, and what
 * its notes say it brought (`packages/i18n/src/releaseNotes/v<x.y.z>.ts`), as
 * text, for a release and for its release candidates. Written as
 * `dist/release.json`, beside the chunk `@j3-bots/prompts` is bundled in,
 * which reads it there. A version with no notes, a nightly's or the source's
 * own `0.0.0`, writes none.
 */
const releaseNotes = (): Plugin => ({
  name: "j3-bots:release-notes",
  generateBundle() {
    const version = packageJson.version;
    const release = /^(\d+\.\d+\.\d+)(?:-rc\.\d+)?$/.exec(version)?.[1];
    const notes = RELEASE_NOTES.find((candidate) => candidate.version === release);
    if (notes === undefined) return;
    this.emitFile({
      type: "asset",
      fileName: "release.json",
      source: `${JSON.stringify({ version, whatsNew: releaseText(notes) })}\n`,
    });
  },
});

/**
 * The WebAssembly of the codecs photos' previews are made with, which the
 * preview worker reads from beside it (`src/attachments/previews/codecs.ts`).
 * Their code is bundled; these are its data.
 */
const codecFiles = () => {
  const require = NodeModule.createRequire(import.meta.url);
  return Object.values(CODEC_FILES).map((module) => ({
    from: require.resolve(module).split(NodePath.sep).join("/"),
    to: `dist/${BUNDLED_CODECS}`,
  }));
};

/** Native accelerators `ws` loads when they are installed, and works without. */
const OPTIONAL_NATIVE = ["bufferutil", "utf-8-validate"];

/**
 * Packages carried beside the bundle, in `dist/node_modules/`, rather than
 * bundled: Playwright, which drives the server's browser, reads its own
 * files (its package.json, its browser list, its injected scripts) from
 * beside its modules at run time.
 */
const CARRIED = { "playwright-core": PLAYWRIGHT };

export default defineConfig({
  pack: {
    // `src/installation.ts` names these outputs for the bundled build.
    entry: {
      bin: "src/bin.ts",
      bridge: "src/bridge/main.ts",
      previewWorker: "src/attachments/previews/worker.ts",
      checkpointWorker: "src/persistence/checkpoints/worker.ts",
    },
    outDir: "dist",
    format: "esm",
    platform: "node",
    // For the release's symbols (scripts/symbols.ts): no copy that ships carries
    // the maps, so no bundle names one.
    sourcemap: "hidden",
    // An application, not a library: nothing imports its types.
    dts: false,
    clean: true,
    deps: {
      alwaysBundle: (id) =>
        !id.startsWith("node:") && !OPTIONAL_NATIVE.includes(id) && !Object.hasOwn(CARRIED, id),
      neverBundle: [...OPTIONAL_NATIVE, ...Object.keys(CARRIED)],
      onlyBundle: false,
    },
    copy: [
      { from: promptFiles("templates"), to: "dist/templates" },
      { from: promptFiles("skills"), to: "dist/skills" },
      ...codecFiles(),
    ],
    banner: { js: "#!/usr/bin/env node" },
    // What the third-party notices are made from (scripts/notices.ts),
    // the release the j3-app skill describes, and what an error report may name.
    plugins: [
      bundleInputs("server"),
      carriedPackages("server", CARRIED),
      releaseNotes(),
      ownCode(NodePath.join(import.meta.dirname, "../.."), OWN_CODE_FILE),
    ],
  },
});
