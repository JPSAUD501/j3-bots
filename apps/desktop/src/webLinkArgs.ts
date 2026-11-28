// SPDX-License-Identifier: AGPL-3.0-or-later

// The web links among the arguments the system starts the app with, once it
// is the system's web browser (webLinks.ts).

/** The longest address a tab takes. */
const MAX_URL = 8192;

/**
 * The web links among `args`, as a launch is given them: each an `http:` or
 * `https:` address whole, never a switch or a path.
 */
export const webLinksIn = (args: ReadonlyArray<string>): ReadonlyArray<string> =>
  args.flatMap((arg) => {
    if (arg.length > MAX_URL || !/^https?:\/\//i.test(arg)) return [];
    const url = URL.parse(arg);
    return url === null || url.username !== "" || url.password !== "" ? [] : [url.href];
  });
