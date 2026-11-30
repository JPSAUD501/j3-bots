// SPDX-License-Identifier: AGPL-3.0-or-later
import { NATIVE_HOST_NAME } from "@j3-bots/chrome-link/protocol";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { regValue } from "../windowsRegistry.ts";
import {
  browserFolders,
  type HostCommand,
  hostManifest,
  LINK_FILE,
  linkFile,
  posixLauncher,
  RELAY_FILE,
  WINDOWS_HOST_KEYS,
  windowsLauncher,
} from "./hostFiles.ts";

// J3 Link's native messaging host on this computer (decision 0141), in the
// app's folder `chrome-link`, which only the person's account reads: the
// relay and its launcher, the manifest the browsers read, the link file with
// where the app listens and its secret, and the extension the person loads.
// Nothing is set up until the person asks, in Settings → Browser; from then
// on every launch writes it again, so a moved or updated app is still the
// one the browsers start. A development build sets up the same host name,
// so the last build set up is the one the browsers reach.

/** Where the host's parts lie in the app's folder `userData`. */
export const hostPlaces = (path: Path.Path, userData: string) => {
  const folder = path.join(userData, "chrome-link");
  return {
    folder,
    relay: path.join(folder, RELAY_FILE),
    launcher: path.join(folder, process.platform === "win32" ? "host.bat" : "host.sh"),
    manifest: path.join(folder, `${NATIVE_HOST_NAME}.json`),
    linkFile: path.join(folder, LINK_FILE),
    extension: path.join(folder, "extension"),
    links: path.join(folder, "links.json"),
  };
};
export type HostPlaces = ReturnType<typeof hostPlaces>;

/**
 * Where the app listens for the host: a named pipe on Windows, else a Unix
 * socket in the app's folder, or in the system's temporary folder when that
 * path is longer than a socket's address may be (104 bytes on macOS).
 */
export const hostAddress = (
  path: Path.Path,
  places: HostPlaces,
  temporary: string,
  mint: string,
): string => {
  if (process.platform === "win32") return `\\\\.\\pipe\\j3-bots-chrome-link-${mint}`;
  const inFolder = path.join(places.folder, "link.sock");
  return new TextEncoder().encode(inFolder).length <= 100
    ? inFolder
    : path.join(temporary, `j3-bots-chrome-link-${mint}.sock`);
};

/** Whether the person set the host up on this computer, in this run or one before. */
export const isSetUp = Effect.fn("ChromeLink.isSetUp")(function* (places: HostPlaces) {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.exists(places.manifest).pipe(Effect.orElseSucceed(() => false));
});

/** The version of the extension in `folder`, as its manifest says. */
export const extensionVersion = Effect.fn("ChromeLink.extensionVersion")(function* (
  folder: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const text = yield* fs.readFileString(path.join(folder, "manifest.json"));
  return yield* Schema.decodeEffect(
    Schema.fromJsonString(Schema.Struct({ version: Schema.String })),
  )(text).pipe(Effect.map(({ version }) => version));
});

/**
 * Writes the host's parts, the link file naming `address` and `secret`, and
 * registers the host with each browser on this computer. `relaySource` is
 * the relay as the app's build carries it; `command` runs the app as Node.
 */
export const writeHost = Effect.fn("ChromeLink.writeHost")(function* (options: {
  readonly places: HostPlaces;
  readonly relaySource: string;
  readonly command: Omit<HostCommand, "relay">;
  readonly address: string;
  readonly secret: string;
  readonly home: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { places } = options;
  yield* fs.makeDirectory(places.folder, { recursive: true, mode: 0o700 });
  yield* fs.chmod(places.folder, 0o700).pipe(Effect.ignore);
  yield* fs.writeFileString(places.linkFile, linkFile(options), { mode: 0o600 });
  yield* fs.chmod(places.linkFile, 0o600).pipe(Effect.ignore);
  yield* fs.writeFileString(places.relay, yield* fs.readFileString(options.relaySource));
  const windows = process.platform === "win32";
  // The launcher lies beside the relay and the link file: on Windows it names them by its own folder.
  const launcher = windows
    ? windowsLauncher(options.command)
    : posixLauncher({
        ...options.command,
        relay: places.relay,
        environment: { ...options.command.environment, J3_CHROME_LINK: places.linkFile },
      });
  yield* fs.writeFileString(places.launcher, launcher, { mode: 0o700 });
  yield* fs.chmod(places.launcher, 0o700).pipe(Effect.ignore);
  const manifest = hostManifest(places.launcher);
  yield* fs.writeFileString(places.manifest, manifest);

  if (windows) {
    for (const key of WINDOWS_HOST_KEYS) {
      if (!(yield* regValue(key, null, places.manifest)).ok)
        yield* Effect.logWarning("Registering J3 Link's host failed", key);
    }
    return;
  }
  const configHome = yield* Config.option(Config.NonEmptyString("XDG_CONFIG_HOME")).pipe(
    Effect.orElseSucceed(() => Option.none<string>()),
  );
  const folders = browserFolders(
    process.platform,
    options.home,
    Option.getOrElse(configHome, () => path.join(options.home, ".config")),
  );
  // Only a browser this computer has: its folder of user data is there.
  for (const folder of folders) {
    if (!(yield* fs.exists(folder).pipe(Effect.orElseSucceed(() => false)))) continue;
    const hosts = path.join(folder, "NativeMessagingHosts");
    yield* fs.makeDirectory(hosts, { recursive: true }).pipe(
      Effect.andThen(fs.writeFileString(path.join(hosts, `${NATIVE_HOST_NAME}.json`), manifest)),
      Effect.catch((error) =>
        Effect.logWarning("Registering J3 Link's host failed", folder, error),
      ),
    );
  }
});

/** Puts the extension the app carries, from `bundled`, in the folder the person loads it from. */
export const copyExtension = Effect.fn("ChromeLink.copyExtension")(function* (
  bundled: string,
  places: HostPlaces,
) {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.remove(places.extension, { recursive: true, force: true });
  yield* fs.copy(bundled, places.extension, { overwrite: true });
});
