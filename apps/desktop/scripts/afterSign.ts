// SPDX-License-Identifier: AGPL-3.0-or-later
import type { AfterPackContext } from "electron-builder";
import { signForVmp } from "./vmp.ts";

// electron-builder runs this for each package once it has edited and signed
// its executable, before it builds the installer (electron-builder.yml,
// `afterSign`). On Windows the VMP signature covers the executable as
// code-signed, so it comes after (scripts/vmp.ts); macOS signs for VMP in
// `afterPack`, and Linux has no VMP.

export default function afterSign(context: AfterPackContext): void {
  if (context.electronPlatformName === "win32") signForVmp(context);
}
