// SPDX-License-Identifier: AGPL-3.0-or-later
import { defineConfig, type Plugin } from "vite-plus";
import { bundleInputs } from "../../scripts/bundle-inputs.ts";
import { bundled, notices, writeLicenses } from "../../scripts/notices.ts";

// J3 Link for Chrome as the browser loads it, unpacked, from `dist`: the
// service worker and the popup's script, each one module with everything
// it imports, beside the manifest, the popup's page, the icons J3 Bots'
// design tokens draw and the licenses. The desktop app carries `dist` and
// writes it where the person loads it from (decision 0141); the release
// carries it zipped.

/** J3 Bots' license files and the notices of what the bundle holds, in the output's folder. */
const licenses = (): Plugin => ({
  name: "j3-bots:licenses",
  writeBundle(output) {
    if (output.dir === undefined) return this.error("The licenses need an output folder.");
    const { text } = notices({
      named: "J3 Link for Chrome",
      holder: "extension",
      inputs: bundled("chrome-link", "its scripts"),
      others: [],
    });
    writeLicenses(output.dir, text);
  },
});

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
    plugins: [bundleInputs("chrome-link"), licenses()],
    outExtensions: () => ({ js: ".js" }),
    copy: [
      { from: "static/manifest.json", to: "dist" },
      { from: "static/popup.html", to: "dist" },
      { from: "static/popup.css", to: "dist" },
      ...["16x16", "32x32", "48x48", "128x128"].map((size) => ({
        from: `../../packages/design-tokens/generated/icons/desktop/${size}.png`,
        to: "dist/icons",
      })),
    ],
  },
});
