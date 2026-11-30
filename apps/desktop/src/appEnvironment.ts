// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Node variables a process the app starts keeps: the certificates the
 * person trusts beyond Node's own (a company proxy's).
 */
const NODE_KEPT = new Set(["NODE_EXTRA_CA_CERTS"]);

/** The person's say on usage data, which no `config.json` setting holds. */
const isUsageData = (name: string) => name.startsWith("J3_TELEMETRY_");

/**
 * Whether `name` is a variable of the app's own environment, which a process
 * it starts for the person must not inherit: Electron's, an AppImage's,
 * Node's and npm's (but the certificates the person trusts), or a J3 Bots
 * setting in the person's shell (but usage data's).
 */
export const isAppOnly = (name: string) =>
  (/^(ELECTRON_|J3_|NODE_|npm_)/.test(name) && !NODE_KEPT.has(name) && !isUsageData(name)) ||
  ["APPIMAGE", "APPDIR", "ARGV0", "OWD"].includes(name);
