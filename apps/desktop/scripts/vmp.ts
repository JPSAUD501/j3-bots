// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off globalConsole:off -- build hooks electron-builder runs, outside any Effect program.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { type FuseConfig, FuseV1Options, FuseVersion } from "@electron/fuses";
import * as Schema from "effect/Schema";
import type { AfterPackContext } from "electron-builder";
import { VMP_SIGNATURE_FILE, VmpSignatureFile } from "../src/vmpSignature.ts";

// Widevine's Verified Media Path for the packages (decision 0177). Electron
// for Content Security comes signed for VMP for development only, which
// license servers in production refuse. castlabs' EVS signs a package for
// production, with the `castlabs-evs` client; it signs only castlabs'
// binaries as released, or with the one set of fuses below. Linux has no
// VMP. Read in castlabs' wiki (EVS, VMP, FAQ) and electron-releases#152.

/**
 * Electron's switches built into the binary: the set castlabs' EVS signs
 * (FAQ, "Can I use @electron/fuses with the free version of ECS and EVS?"),
 * on every platform, so there is one binary to reason about. Cookies are
 * written encrypted with the system's key store (decision 0110); the app is
 * never Node (`ELECTRON_RUN_AS_NODE`), takes no `NODE_OPTIONS` and no
 * inspector switches, and loads only its own asar, checked against the
 * digest electron-builder writes. Fuses newer than these keep their
 * defaults, as castlabs requires.
 */
export const fuses = (resetAdHocDarwinSignature: boolean): FuseConfig => ({
  version: FuseVersion.V1,
  resetAdHocDarwinSignature,
  [FuseV1Options.RunAsNode]: false,
  [FuseV1Options.EnableCookieEncryption]: true,
  [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
  [FuseV1Options.EnableNodeCliInspectArguments]: false,
  [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
  [FuseV1Options.OnlyLoadAppFromAsar]: true,
  [FuseV1Options.LoadBrowserProcessSpecificV8Snapshot]: false,
  [FuseV1Options.GrantFileProtocolExtraPrivileges]: true,
});

/**
 * Whether this build signs for VMP in production: `J3_VMP_SIGNING=production`,
 * which only the release workflow sets, and only when its `vmp-signing`
 * environment holds the EVS account, with `J3_EVS_PYTHON`, the Python the
 * EVS client is installed in and logged in from. Any other build keeps the
 * development signature and needs no account.
 */
const production = (): boolean => {
  const asked = process.env["J3_VMP_SIGNING"] ?? "";
  if (asked === "") return false;
  if (asked !== "production") {
    throw new Error(`J3_VMP_SIGNING is "${asked}"; the only value it takes is "production".`);
  }
  return true;
};

/**
 * Signs the package in `context.appOutDir` for VMP in production, and checks
 * the signature, when this build is asked to; otherwise says it keeps the
 * development signature. A failure fails the build: a build asked to sign
 * never ships with the development signature, nor half-signed. First it
 * writes, among the package's resources, the file that tells the app it
 * carries the production signature (src/vmpSignature.ts), so the browser
 * offers no other browser for protected video there. The client finds the
 * app by its name and signs the binary Widevine checks: the executable on
 * Windows, the framework on macOS.
 */
export const signForVmp = (context: AfterPackContext): void => {
  if (!production()) {
    console.log(`  • VMP             development signature (${context.electronPlatformName})`);
    return;
  }
  const python = process.env["J3_EVS_PYTHON"] ?? "";
  if (python === "") {
    throw new Error("J3_VMP_SIGNING is production, but J3_EVS_PYTHON names no Python.");
  }
  NodeFS.writeFileSync(
    NodePath.join(context.packager.getResourcesDir(context.appOutDir), VMP_SIGNATURE_FILE),
    Schema.encodeSync(Schema.fromJsonString(VmpSignatureFile))({ signature: "production" }),
  );
  const name = context.packager.appInfo.productFilename;
  for (const command of ["sign-pkg", "verify-pkg"]) {
    NodeChildProcess.execFileSync(
      python,
      [
        "-m",
        "castlabs_evs.vmp",
        "--no-ask",
        command,
        "--streaming",
        "--name-hint",
        name,
        context.appOutDir,
      ],
      { stdio: "inherit" },
    );
  }
  console.log(`  • VMP             production signature (${context.electronPlatformName})`);
};
