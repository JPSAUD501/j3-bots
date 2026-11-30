// SPDX-License-Identifier: AGPL-3.0-or-later
import { defineConfig } from "vite-plus";

// J3 Link for Chrome as the browser loads it, unpacked, from `dist`: the
// service worker and the popup's script, each one module with everything
// it imports, beside the manifest, the popup's page, the icons J3 Bots'
// design tokens draw and the license. The desktop app carries `dist` and
// writes it where the person loads it from (decision 0141); the release
// carries it zipped.

export default defineConfig({
  pack: {
    entry: { background: "src/background.ts", popup: "src/popup.ts" },
    platform: "browser",
    format: "esm",
    outDir: "dist",
    clean: true,
    sourcemap: false,
    dts: false,
    deps: { alwaysBundle: () => true, onlyBundle: false },
    outExtensions: () => ({ js: ".js" }),
    copy: [
      { from: "static/manifest.json", to: "dist" },
      { from: "static/popup.html", to: "dist" },
      { from: "static/popup.css", to: "dist" },
      { from: "../../LICENSE", to: "dist" },
      ...["16x16", "32x32", "48x48", "128x128"].map((size) => ({
        from: `../../packages/design-tokens/generated/icons/desktop/${size}.png`,
        to: "dist/icons",
      })),
    ],
  },
});
