// SPDX-License-Identifier: AGPL-3.0-or-later
import { defineConfig } from "vite-plus";

// The main process and the preload script (`vp pack`, tsdown), as T3 Code
// builds its own: every dependency bundled in, Electron left to the runtime.
// The input hook screen recordings read keys and clicks through
// (`uiohook-napi`, decision 0098) is a native module: its prebuilt binary
// for each desktop target is copied beside the bundle, under
// `dist/native/uiohook/uiohook-napi/prebuilds/<platform>-<arch>/`, and loaded
// from there (src/recording/input.ts), with its licenses and notice
// (notices/uiohook); electron-builder.yml keeps them out of the asar.
// Playwright (`playwright-core`), which drives the app's own browser
// (decision 0110), reads its own files by path as it runs: it stays out of
// the bundle, and the parts of its package it runs, with its license and
// notices, are copied to `dist/node_modules/playwright-core`, where the
// bundle's import finds it.
// electron-chrome-extensions (decision 0129), which gives the browser's
// extensions the `chrome.*` APIs Electron leaves out, finds the preload
// script it gives their pages and workers by resolving its own package
// (`electron-chrome-extensions/preload`): it stays out of the bundle too, and
// its package's parts it runs, with its one dependency `debug` and that one's
// `ms`, each with its license, are copied to `dist/node_modules`.
// The notices of the T3 Code the bundle carries, adapted under MIT: the
// desktop's own browser's (NOTICE) and the driver's (packages/browser), in
// `dist/notices`.
// The bots' pointers the browser draws in its pages (decision 0110), which the
// web client's build bundles with the client's own pointer: `dist/presence.js`.
// Reader mode's page script, with Mozilla's Readability (Apache-2.0) in it,
// is a script of its own that the main process runs in a page: `dist/reader.js`,
// with Readability's license in `dist/notices/readability`.
// The preload script is CommonJS, the only form a sandboxed preload can be.
// J3 Link's relay is CommonJS too, a script on its own that the browsers
// start, which the app copies out of its build (src/chromeLink/host.ts).
// Tests use the root configuration.

/** What the main process loads from outside the bundle, beside Electron. */
const OUTSIDE = new Set(["electron", "playwright-core", "electron-chrome-extensions"]);

const shared = () => ({
  platform: "node" as const,
  sourcemap: true,
  // An application, not a library: nothing imports its types.
  dts: false,
  deps: {
    alwaysBundle: (id: string) => !OUTSIDE.has(id) && !id.startsWith("node:"),
    neverBundle: [...OUTSIDE],
    onlyBundle: false as const,
  },
});

export default defineConfig({
  pack: [
    {
      ...shared(),
      entry: { main: "src/main.ts" },
      format: "esm",
      outDir: "dist",
      clean: true,
      copy: [
        {
          from: "node_modules/uiohook-napi/prebuilds/*/uiohook-napi.node",
          to: "dist/native/uiohook",
          flatten: false,
        },
        { from: "node_modules/uiohook-napi/LICENSE", to: "dist/native/uiohook", flatten: false },
        { from: "notices/uiohook/*", to: "dist/native/uiohook" },
        { from: "NOTICE", to: "dist/notices/desktop-browser" },
        { from: "../web/dist-presence/presence.js", to: "dist" },
        { from: "node_modules/@mozilla/readability/LICENSE.md", to: "dist/notices/readability" },
        { from: "../../packages/browser/NOTICE", to: "dist/notices/browser" },
        ...[
          "package.json",
          "index.js",
          "index.mjs",
          "browsers.json",
          "LICENSE",
          "NOTICE",
          "ThirdPartyNotices.txt",
          "lib/**",
        ].map((file) => ({
          from: `node_modules/playwright-core/${file}`,
          to: "dist/node_modules",
          flatten: false,
        })),
        ...[
          "electron-chrome-extensions/package.json",
          "electron-chrome-extensions/LICENSE.md",
          "electron-chrome-extensions/dist/esm/index.mjs",
          "electron-chrome-extensions/dist/chrome-extension-api.preload.js",
          "debug/package.json",
          "debug/LICENSE",
          "debug/src/**",
          "ms/package.json",
          "ms/index.js",
          "ms/license.md",
        ].map((file) => ({
          from: `node_modules/${file}`,
          to: "dist/node_modules",
          flatten: false,
        })),
      ],
    },
    {
      ...shared(),
      // The app's windows' preload, the tabs' pages' (pageKeys, pageGestures), the Chrome Web Store
      // page's (decision 0129), and J3 Link's relay (decision 0141), which the app runs
      // as Node for the browsers.
      entry: {
        preload: "src/preload.ts",
        storePage: "src/browser/storePage.preload.ts",
        pageKeys: "src/browser/pageKeys.preload.ts",
        pageGestures: "src/browser/pageGestures.preload.ts",
        chromeLinkRelay: "src/chromeLink/relay.ts",
      },
      format: "cjs",
      outDir: "dist",
      clean: false,
      outExtensions: () => ({ js: ".cjs" }),
    },
    {
      ...shared(),
      // Run in a page, in a world of its own: everything it uses is in it.
      platform: "browser",
      entry: { reader: "src/browser/reader.page.ts" },
      format: "iife",
      outDir: "dist",
      clean: false,
      sourcemap: false,
      minify: true,
      outputOptions: { entryFileNames: "[name].js" },
    },
  ],
});
