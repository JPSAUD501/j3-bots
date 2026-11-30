// SPDX-License-Identifier: AGPL-3.0-or-later

// The name the desktop's browser gives itself (decision 0112). Electron's
// default agent names the platform, Chromium and Electron truly, and puts the
// app's name and version between them: the package's name in development
// (`@j3-bots/desktop/0.0.0`), the product's in a packaged build. Both say
// "bots", which sites read as a crawler's: Mercado Livre's sign-in page leaves
// out its "Sign in with Google" button for any agent with "bot" in it
// (Verified on 2026-12-01). So the app's token is `J3/<version>` in every
// build, and nothing else of the agent changes.

/** The token the app names itself by: J3 and its version, never with "bot" in it. */
const appToken = (version: string): string => `J3/${version}`;

/**
 * `electronDefault`, Electron's own agent, with the app's token, whatever
 * stands between the engine's `(KHTML, like Gecko)` and `Chrome/`, made
 * `appToken(version)`. An agent of another shape gets the token at its end.
 */
export const browserUserAgent = (electronDefault: string, version: string): string => {
  const token = appToken(version);
  const shaped = /^(.*\(KHTML, like Gecko\)) .*?(Chrome\/.*)$/.exec(electronDefault);
  return shaped === null ? `${electronDefault} ${token}` : `${shaped[1]} ${token} ${shaped[2]}`;
};
