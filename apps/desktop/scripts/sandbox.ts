// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- read by the development launcher and the smoke, run by Node with no Effect runtime.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

/**
 * Whether Chromium's setuid sandbox helper beside `electron`, the
 * executable, is installed: root-owned with mode 4755. A package manager's
 * copy never is, and where the system also refuses unprivileged user
 * namespaces (Ubuntu's AppArmor default), Electron will not start
 * sandboxed. Development then runs with `--no-sandbox`, as T3 Code's
 * launcher does, and the browser's extensions stay off (decision 0129); a
 * packaged build installs the helper.
 */
export const sandboxInstalled = (electron: string): boolean => {
  if (process.platform !== "linux") return true;
  try {
    const helper = NodeFS.statSync(NodePath.join(NodePath.dirname(electron), "chrome-sandbox"));
    return helper.uid === 0 && (helper.mode & 0o4777) === 0o4755;
  } catch {
    return false;
  }
};
