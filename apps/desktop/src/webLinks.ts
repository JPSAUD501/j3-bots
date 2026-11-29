// SPDX-License-Identifier: AGPL-3.0-or-later
import { app } from "electron";
import { webLinksIn } from "./webLinkArgs.ts";

// Web links the system hands the app once it is the system's web browser:
// among the arguments a launch is given, or a second launch hands over
// (Linux, Windows), and from the system on macOS (`open-url`). Each opens in
// a tab of the person's own, in front, once the browser is there to open it.

interface WebLinks {
  /** Takes the web links among `args`, as a launch is given them. */
  readonly receive: (args: ReadonlyArray<string>) => void;
  /** Opens each link with `open` from now on, those that waited first. */
  readonly serve: (open: (url: string) => void) => void;
  /** Whether a link waits for the browser, as one the launch was given, or macOS handed over as it started. */
  readonly waiting: () => boolean;
}

/**
 * Starts taking web links: this launch's own at once, and on macOS those the
 * system hands over, which it may do before the app is ready. Called before
 * `ready`.
 */
export const start = (): WebLinks => {
  const waiting: Array<string> = [];
  let open: ((url: string) => void) | null = null;
  const receive = (args: ReadonlyArray<string>) => {
    for (const url of webLinksIn(args)) {
      if (open === null) waiting.push(url);
      else open(url);
    }
  };
  receive(process.argv);
  app.on("open-url", (_event, url) => receive([url]));
  return {
    receive,
    serve: (opener) => {
      open = opener;
      for (const url of waiting.splice(0)) opener(url);
    },
    waiting: () => waiting.length > 0,
  };
};
