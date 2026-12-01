// SPDX-License-Identifier: AGPL-3.0-or-later

// The names the desktop app gives itself (decision 0151).
//
// The browser's tabs name themselves as a Chromium build does: Chromium's
// own agent, with its platform and its version as Chromium reduces them.
// Electron's agent adds `Electron/<version>` and the app's name, and some
// sites refuse any agent with `Electron/` in it: Microsoft Teams sends it to
// a blank page instead of its app.
//
// The app's own windows keep Electron's agent, with the app's token made
// `J3/<version>`: Electron's is the package's name in development
// (`@j3-bots/desktop/0.0.0`) and the product's when packaged, and both say
// "bots", which sites read as a crawler's.

/**
 * The platform Chromium's agent names on `platform`, whatever the system's
 * version or processor (`GetUnifiedPlatform` in Chromium's
 * `components/embedder_support/user_agent_utils.cc`).
 */
const unifiedPlatform = (platform: NodeJS.Platform): string =>
  platform === "win32"
    ? "Windows NT 10.0; Win64; x64"
    : platform === "darwin"
      ? "Macintosh; Intel Mac OS X 10_15_7"
      : "X11; Linux x86_64";

/**
 * The agent a Chromium build of `chromiumVersion` sends on `platform`: its
 * major version only, as `<major>.0.0.0`. The full version stays in the
 * client hints, as in Chromium.
 */
export const chromiumUserAgent = (platform: NodeJS.Platform, chromiumVersion: string): string => {
  const major = chromiumVersion.replace(/\..*$/, "");
  return `Mozilla/5.0 (${unifiedPlatform(platform)}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
};

/**
 * `electronDefault`, Electron's own agent, with whatever stands between the
 * engine's `(KHTML, like Gecko)` and `Chrome/` made `J3/<version>`. An agent
 * of another shape gets the token at its end.
 */
export const appUserAgent = (electronDefault: string, version: string): string => {
  const token = `J3/${version}`;
  const shaped = /^(.*\(KHTML, like Gecko\)) .*?(Chrome\/.*)$/.exec(electronDefault);
  return shaped === null ? `${electronDefault} ${token}` : `${shaped[1]} ${token} ${shaped[2]}`;
};
