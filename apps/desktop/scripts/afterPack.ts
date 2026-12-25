// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off globalConsole:off -- a build hook electron-builder runs, outside any Effect program.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { listPackage } from "@electron/asar";
import { BUNDLED_EXTENSIONS } from "@j3-bots/browser/extensions";
import { type AfterPackContext, Arch } from "electron-builder";
import {
  LICENSE_FILES,
  READABLE_LICENSES,
  bundled,
  notices,
  noticesIn,
  writeLicenses,
} from "../../../scripts/notices.ts";
import { checkServerRuntime, isPlatform, platformBuild } from "../../../scripts/release-layout.ts";
import { fuses, signForVmp } from "./vmp.ts";

// electron-builder runs this for each package once its files are laid out,
// before it signs and packs them (electron-builder.yml, `afterPack`). It
// writes J3 Bots' license and the third-party notices of what the package
// holds (scripts/notices.ts), beside Electron's own. It then writes Electron's
// fuses, and on macOS signs for VMP, which must come before the app is
// code-signed (scripts/vmp.ts).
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

/** Electron's license and Chromium's, which electron-builder leaves in each package. */
const ELECTRON_LICENSES = ["LICENSE.electron.txt", "LICENSES.chromium.html"];

/**
 * How a line of the notices names one package known to be in each part of the
 * app a build of its own makes or copies: the main process, reader mode's
 * script, what is copied beside them, what Playwright's own bundles hold, and
 * the web client. Each is there, or a build no longer records what it holds.
 */
const KNOWN_PACKAGES = [
  "electron-updater ",
  "@mozilla/readability ",
  "playwright-core ",
  "uiohook-napi ",
  "- jpeg-js@",
  "react-dom ",
];

const NOTICES_FOLDER = NodePath.join(import.meta.dirname, "..", "notices");

/** What the packaging adds to the app for a platform, after this hook or from Electron's archive. */
const addedByPackaging = (platform: string) => {
  switch (platform) {
    case "linux":
      return noticesIn("The AppImage's own parts", NodePath.join(NOTICES_FOLDER, "appimage"));
    case "win32":
      return noticesIn("The installer's own parts", NodePath.join(NOTICES_FOLDER, "installer"));
    default:
      return noticesIn("Electron's updater", NodePath.join(NOTICES_FOLDER, "electron-mac"));
  }
};

/**
 * Writes the package's licenses where Electron's are: beside the executable,
 * or among a macOS app's resources. The Licenses page reads the same from the
 * web client's folder.
 */
const writePackageLicenses = (context: AfterPackContext, platform: string) => {
  const resources = context.packager.getResourcesDir(context.appOutDir);
  const mac = context.electronPlatformName === "darwin";
  const folder = mac ? resources : context.appOutDir;
  for (const file of ELECTRON_LICENSES) {
    if (!NodeFS.existsSync(NodePath.join(folder, file))) {
      throw new Error(`The ${platform} package lacks Electron's ${file}.`);
    }
  }
  const inside = mac ? "" : "resources/";
  const carriesServer = isPlatform(platform) && platformBuild(platform).serverRuntime;
  const { packages, readable, text } = notices({
    named: `J3 Bots ${context.packager.appInfo.version} for ${platform}, the desktop app`,
    holder: "app",
    inputs: [
      ...bundled("desktop", `${inside}app.asar`),
      ...bundled("presence", `${inside}app.asar`),
      ...bundled("web", `${inside}web/dist`),
    ],
    others: [
      {
        title: "Electron and Chromium",
        text: `Their licenses are in ${ELECTRON_LICENSES.join(" and ")}, beside these notices.`,
      },
      ...(carriesServer
        ? [
            {
              title: "J3 Bots' server, with Node.js",
              text: `The server the app runs on this computer has notices of its own, in ${inside}server-runtime/THIRD_PARTY_NOTICES.`,
            },
          ]
        : []),
      {
        title: BUNDLED_EXTENSIONS.map(({ name }) => name).join(" and "),
        text: `The extensions that come with J3 Browser, each with its license, are in ${inside}bundled-extensions, where NOTICE says what they are.`,
      },
      {
        title: "J3 Link for Chrome",
        text: `The extension has notices of its own, in ${inside}chrome-link/dist/THIRD_PARTY_NOTICES.`,
      },
      noticesIn("The input hook", NodePath.join(NOTICES_FOLDER, "uiohook")),
      addedByPackaging(context.electronPlatformName),
    ],
  });
  const missing = KNOWN_PACKAGES.filter((name) => !text.includes(`\n${name}`));
  if (missing.length > 0) {
    throw new Error(`The ${platform} package's notices do not name ${missing.join(", ")}.`);
  }
  writeLicenses(folder, text);
  NodeFS.writeFileSync(NodePath.join(resources, "web", "dist", READABLE_LICENSES), readable);
  console.log(`  • licenses        ${packages} third-party packages`);
};

export default async function afterPack(context: AfterPackContext): Promise<void> {
  const platform = `${context.electronPlatformName}-${Arch[context.arch]}`;
  // Before anything is signed: on macOS the signatures cover the resources.
  writePackageLicenses(context, platform);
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
  // J3 Link for Chrome (decision 0141), with its manifest and its licenses.
  const chromeLink = NodePath.join(
    context.packager.getResourcesDir(context.appOutDir),
    "chrome-link",
    "dist",
  );
  for (const file of ["manifest.json", "background.js", ...LICENSE_FILES]) {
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
