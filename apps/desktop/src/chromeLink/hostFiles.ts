// SPDX-License-Identifier: AGPL-3.0-or-later
import { NATIVE_HOST_NAME } from "@j3-bots/chrome-link/protocol";
import { EXTENSION_ORIGIN } from "./listener.ts";

// What J3 Link's native messaging host is on disk (decision 0141), and where
// each browser looks for it, for the person's account alone, which needs no
// admin (Read, https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging#native-messaging-host-location):
//
// - Linux and macOS: the host's manifest, in `NativeMessagingHosts` in the
//   browser's own folder of user data.
// - Windows: a key under the person's registry whose default value is the
//   manifest's path. Edge reads its own key, then Chromium's and Chrome's
//   (Read, https://learn.microsoft.com/en-us/microsoft-edge/extensions/developer-guide/native-messaging);
//   a Chromium build, Brave's among them, Chromium's then Chrome's (Read,
//   chromium `chrome/browser/extensions/api/messaging/launch_context_win.cc`).

/** The manifest the browsers read: the launcher to start, and the one extension that may. */
export const hostManifest = (launcher: string): string =>
  `${JSON.stringify(
    {
      name: NATIVE_HOST_NAME,
      description: "J3 Bots",
      path: launcher,
      type: "stdio",
      allowed_origins: [EXTENSION_ORIGIN],
    },
    null,
    2,
  )}\n`;

/** The link file, which tells the relay where the app listens and the secret that proves it. */
export const linkFile = (link: { readonly address: string; readonly secret: string }): string =>
  JSON.stringify({ address: link.address, secret: link.secret });

/** The registry keys, under `HKCU`, that name the manifest on Windows. */
export const WINDOWS_HOST_KEYS: ReadonlyArray<string> = [
  "Software\\Google\\Chrome\\NativeMessagingHosts",
  "Software\\Microsoft\\Edge\\NativeMessagingHosts",
  "Software\\Chromium\\NativeMessagingHosts",
].map((key) => `${key}\\${NATIVE_HOST_NAME}`);

/**
 * The folders of user data of the browsers J3 Link runs in, on Linux and
 * macOS. Chrome's, Chromium's and Edge's are Read in their documentation
 * above; Brave's is Read on Linux (brave-core
 * `chromium_src/chrome/common/chrome_paths_linux.cc`) and Assumed on macOS.
 */
export const browserFolders = (
  platform: NodeJS.Platform,
  home: string,
  configHome: string,
): ReadonlyArray<string> => {
  if (platform === "darwin") {
    const support = `${home}/Library/Application Support`;
    return [
      `${support}/Google/Chrome`,
      `${support}/Chromium`,
      `${support}/Microsoft Edge`,
      `${support}/BraveSoftware/Brave-Browser`,
    ];
  }
  if (platform === "linux")
    return [
      `${configHome}/google-chrome`,
      `${configHome}/chromium`,
      `${configHome}/microsoft-edge`,
      `${configHome}/BraveSoftware/Brave-Browser`,
    ];
  return [];
};

/** The relay's file, beside the launcher. */
export const RELAY_FILE = "relay.cjs";
/** The link file, beside the launcher: where the app listens, and its secret. */
export const LINK_FILE = "link.json";

/** What starts the host: the program, its arguments, and the environment it needs. */
export interface HostCommand {
  readonly program: string;
  readonly relay: string;
  readonly environment: Readonly<Record<string, string>>;
}

/** `text` as one word of a POSIX shell, whatever it holds. */
const shellWord = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;

/** The launcher on Linux and macOS, a shell script the browser runs with its own arguments. */
export const posixLauncher = (command: HostCommand): string =>
  [
    "#!/bin/sh",
    "# J3 Link's native messaging host, which J3 Bots wrote: it starts J3 Bots as Node on its relay.",
    ...Object.entries({ ...command.environment, ELECTRON_RUN_AS_NODE: "1" }).map(
      ([name, value]) => `export ${name}=${shellWord(value)}`,
    ),
    `exec ${shellWord(command.program)} ${shellWord(command.relay)} "$@"`,
    "",
  ].join("\n");

/**
 * The launcher on Windows, a batch file the browser runs through `cmd.exe`
 * with its own arguments, in the folder of the relay and the link file.
 * `cmd.exe` reads a batch file in the console's code page, not as UTF-8, so
 * the launcher turns it to UTF-8 before any path, and names the files beside
 * it by its own folder (`%~dp0`), which `cmd.exe` gives whole, whatever the
 * person's name in it. A Windows path holds no `"`; a `%` in one is doubled,
 * as a batch file reads it once.
 */
export const windowsLauncher = (command: Omit<HostCommand, "relay">): string => {
  const literal = (text: string) => text.replaceAll("%", "%%");
  return [
    "@echo off",
    "chcp 65001 >nul",
    "rem J3 Link's native messaging host, which J3 Bots wrote: it starts J3 Bots as Node on its relay.",
    ...Object.entries({ ...command.environment, ELECTRON_RUN_AS_NODE: "1" }).map(
      ([name, value]) => `set "${name}=${literal(value)}"`,
    ),
    `set "J3_CHROME_LINK=%~dp0${LINK_FILE}"`,
    `"${literal(command.program)}" "%~dp0${RELAY_FILE}" %*`,
    "",
  ].join("\r\n");
};
