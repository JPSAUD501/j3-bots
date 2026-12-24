// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off globalConsole:off -- a build hook electron-builder runs, outside any Effect program.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { listPackage } from "@electron/asar";
import { BUNDLED_EXTENSIONS } from "@j3-bots/browser/extensions";
import { type AfterPackContext, Arch } from "electron-builder";
import { checkServerRuntime, isPlatform, platformBuild } from "../../../scripts/release-layout.ts";
import { fuses, signForVmp } from "./vmp.ts";

// electron-builder runs this for each package once its files are laid out,
// before it signs and packs them (electron-builder.yml, `afterPack`). It
// writes Electron's fuses, then on macOS signs for VMP, which must come
// before the app is code-signed (scripts/vmp.ts).
// electron-builder only warns when a folder `extraResources` names is
// missing, so this is what fails a build whose package would lack the input
// hook screen recordings need, or local mode:
// a package for a platform the server runtime is built for carries that
// runtime, of the app's own version; any other carries none. Every package
// carries the extensions that come with the browser (decision 0129), at
// their pinned versions, and J3 Link for Chrome (decision 0141). None
// carries a source map, which are megabytes nobody uses there: the release
// publishes them as a file of their own (scripts/symbols.ts).

/** The source maps a package laid out in `folder` holds, in its asar too. */
const sourceMapsIn = (folder: string, asar: string): ReadonlyArray<string> =>
  [
    ...NodeFS.readdirSync(folder, { encoding: "utf8", recursive: true }),
    ...listPackage(asar, { isPack: false }).map((file) => `app.asar${file}`),
  ].filter((file) => file.endsWith(".map"));

export default async function afterPack(context: AfterPackContext): Promise<void> {
  const platform = `${context.electronPlatformName}-${Arch[context.arch]}`;
  // Writing the fuses breaks the ad hoc signature an Apple Silicon binary needs to run at all.
  await context.packager.addElectronFuses(
    context,
    fuses(context.electronPlatformName === "darwin" && context.arch === Arch.arm64),
  );
  console.log(`  • fuses           ${platform}`);
  if (context.electronPlatformName === "darwin") signForVmp(context);
  const maps = sourceMapsIn(
    context.appOutDir,
    NodePath.join(context.packager.getResourcesDir(context.appOutDir), "app.asar"),
  );
  if (maps.length > 0) {
    throw new Error(`The ${platform} package carries source maps: ${maps.join(", ")}.`);
  }
  // The input hook screen recordings read keys and clicks through
  // (decision 0098), unpacked beside the asar, since a native module loads
  // only from a real file; and the licenses it ships under, beside it.
  const native = NodePath.join(
    context.packager.getResourcesDir(context.appOutDir),
    "app.asar.unpacked",
    "dist",
    "native",
    "uiohook",
  );
  const hook = NodePath.join(native, "uiohook-napi", "prebuilds", platform, "uiohook-napi.node");
  if (!NodeFS.existsSync(hook)) {
    throw new Error(`The ${platform} package lacks the input hook screen recordings need.`);
  }
  for (const notice of ["NOTICE", "COPYING", "COPYING.LESSER", "uiohook-napi/LICENSE"]) {
    if (!NodeFS.existsSync(NodePath.join(native, notice))) {
      throw new Error(`The ${platform} package lacks the input hook's ${notice}.`);
    }
  }
  console.log(`  • input hook      ${platform}`);
  const extensionsNotice = NodePath.join(
    context.packager.getResourcesDir(context.appOutDir),
    "bundled-extensions",
    "NOTICE",
  );
  if (!NodeFS.existsSync(extensionsNotice)) {
    throw new Error(`The ${platform} package lacks the bundled extensions' NOTICE.`);
  }
  for (const extension of BUNDLED_EXTENSIONS) {
    const manifest = NodePath.join(
      context.packager.getResourcesDir(context.appOutDir),
      "bundled-extensions",
      extension.id,
      "manifest.json",
    );
    const text = NodeFS.existsSync(manifest) ? NodeFS.readFileSync(manifest, "utf8") : "";
    if (!text.includes(`"version":"${extension.version}"`)) {
      throw new Error(`The ${platform} package lacks ${extension.name} ${extension.version}.`);
    }
    console.log(`  • extension       ${extension.name} ${extension.version}`);
  }
  // J3 Link for Chrome (decision 0141), with its manifest and its license.
  const chromeLink = NodePath.join(
    context.packager.getResourcesDir(context.appOutDir),
    "chrome-link",
    "dist",
  );
  for (const file of ["manifest.json", "background.js", "LICENSE"]) {
    if (!NodeFS.existsSync(NodePath.join(chromeLink, file))) {
      throw new Error(`The ${platform} package lacks J3 Link for Chrome's ${file}.`);
    }
  }
  console.log(`  • J3 Link         ${platform}`);
  const runtime = NodePath.join(
    context.packager.getResourcesDir(context.appOutDir),
    "server-runtime",
  );
  if (isPlatform(platform) && platformBuild(platform).serverRuntime) {
    const manifest = checkServerRuntime(runtime, {
      platform,
      version: context.packager.appInfo.version,
    });
    console.log(
      `  • server runtime  J3 Bots ${manifest.version} for ${platform}, Node.js ${manifest.node}`,
    );
    return;
  }
  if (NodeFS.existsSync(runtime)) {
    throw new Error(
      `The ${platform} package carries a server runtime, but local mode does not run there.`,
    );
  }
}
