// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ImportBrowser } from "@j3-bots/desktop-bridge/browserImport";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

// Where the other browsers keep their profiles on this computer, as each
// installs itself by default, and the profiles each lists. Found only when
// the person opens the import in Settings → Browser; nothing is read here but
// the browsers' own lists of profiles.

export type ChromiumBrowser = Exclude<ImportBrowser, "firefox">;

/** A profile found: its browser, the name that browser shows, and its folder. */
export interface FoundProfile {
  readonly browser: ImportBrowser;
  readonly name: string;
  readonly folder: string;
}

interface Places {
  readonly platform: NodeJS.Platform;
  readonly home: string;
  /** `$XDG_CONFIG_HOME` on Linux, where it is set: `~/.config` otherwise. */
  readonly configHome: string | undefined;
  /** `%LOCALAPPDATA%` and `%APPDATA%` on Windows, where they are set. */
  readonly localAppData: string | undefined;
  readonly appData: string | undefined;
}

/** The user's configuration folder on Linux, which Chromium browsers keep theirs in. */
const linuxConfig = (places: Places, join: (...segments: ReadonlyArray<string>) => string) =>
  places.configHome ?? join(places.home, ".config");

/**
 * The folders each Chromium browser keeps its profiles in ("User Data"), the
 * ones a Snap or a Flatpak install keeps included, on Linux.
 */
export const chromiumFolders = (
  places: Places,
  join: (...segments: ReadonlyArray<string>) => string,
): ReadonlyArray<{ readonly browser: ChromiumBrowser; readonly folder: string }> => {
  const { platform, home } = places;
  if (platform === "darwin") {
    const support = join(home, "Library", "Application Support");
    return [
      { browser: "chrome", folder: join(support, "Google", "Chrome") },
      { browser: "chromium", folder: join(support, "Chromium") },
      { browser: "edge", folder: join(support, "Microsoft Edge") },
      { browser: "brave", folder: join(support, "BraveSoftware", "Brave-Browser") },
    ];
  }
  if (platform === "win32") {
    const local = places.localAppData;
    if (local === undefined) return [];
    return [
      { browser: "chrome", folder: join(local, "Google", "Chrome", "User Data") },
      { browser: "chromium", folder: join(local, "Chromium", "User Data") },
      { browser: "edge", folder: join(local, "Microsoft", "Edge", "User Data") },
      { browser: "brave", folder: join(local, "BraveSoftware", "Brave-Browser", "User Data") },
    ];
  }
  const config = linuxConfig(places, join);
  const flatpak = (id: string, ...rest: ReadonlyArray<string>) =>
    join(home, ".var", "app", id, "config", ...rest);
  return [
    { browser: "chrome", folder: join(config, "google-chrome") },
    { browser: "chrome", folder: flatpak("com.google.Chrome", "google-chrome") },
    { browser: "chromium", folder: join(config, "chromium") },
    { browser: "chromium", folder: join(home, "snap", "chromium", "common", "chromium") },
    { browser: "chromium", folder: flatpak("org.chromium.Chromium", "chromium") },
    { browser: "edge", folder: join(config, "microsoft-edge") },
    { browser: "edge", folder: flatpak("com.microsoft.Edge", "microsoft-edge") },
    { browser: "brave", folder: join(config, "BraveSoftware", "Brave-Browser") },
    {
      browser: "brave",
      folder: join(home, "snap", "brave", "current", ".config", "BraveSoftware", "Brave-Browser"),
    },
    { browser: "brave", folder: flatpak("com.brave.Browser", "BraveSoftware", "Brave-Browser") },
  ];
};

/** The folders Firefox keeps its list of profiles in (`profiles.ini`). */
export const firefoxFolders = (
  places: Places,
  join: (...segments: ReadonlyArray<string>) => string,
): ReadonlyArray<string> => {
  const { platform, home } = places;
  if (platform === "darwin") return [join(home, "Library", "Application Support", "Firefox")];
  if (platform === "win32") {
    return places.appData === undefined ? [] : [join(places.appData, "Mozilla", "Firefox")];
  }
  // Newer versions of Firefox keep their profiles under the configuration folder (Assumed).
  return [
    join(linuxConfig(places, join), "mozilla", "firefox"),
    join(home, ".mozilla", "firefox"),
    join(home, "snap", "firefox", "common", ".mozilla", "firefox"),
    join(home, ".var", "app", "org.mozilla.firefox", ".mozilla", "firefox"),
  ];
};

/** The part of Chromium's `Local State` that lists its profiles, by folder, with their names. */
const LocalState = Schema.fromJsonString(
  Schema.Struct({
    profile: Schema.Struct({
      info_cache: Schema.Record(
        Schema.String,
        Schema.Struct({ name: Schema.optionalKey(Schema.String) }),
      ),
    }),
  }),
);
const decodeLocalState = Schema.decodeUnknownOption(LocalState);

/**
 * The profiles a Chromium `Local State` lists: each one's folder, under the
 * browser's own, and its name. A folder's name is the browser's own, never a
 * path: one that leaves the browser's folder is not taken.
 */
export const chromiumProfilesIn = (
  localState: string,
): ReadonlyArray<{ readonly folder: string; readonly name: string }> =>
  Option.match(decodeLocalState(localState), {
    onNone: () => [],
    onSome: (state) =>
      Object.entries(state.profile.info_cache)
        .filter(([folder]) => /^[^/\\]+$/.test(folder) && folder !== "." && folder !== "..")
        .map(([folder, { name }]) => ({ folder, name: name ?? folder })),
  });

/** One section of an INI file: its name and its keys. */
interface IniSection {
  readonly name: string;
  readonly keys: ReadonlyMap<string, string>;
}

const iniSections = (text: string): ReadonlyArray<IniSection> => {
  const sections: Array<{ name: string; keys: Map<string, string> }> = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "" || line.startsWith(";") || line.startsWith("#")) continue;
    const header = /^\[(.+)\]$/.exec(line);
    if (header?.[1] !== undefined) {
      sections.push({ name: header[1], keys: new Map() });
      continue;
    }
    const equals = line.indexOf("=");
    const section = sections.at(-1);
    if (equals > 0 && section !== undefined) {
      section.keys.set(line.slice(0, equals).trim(), line.slice(equals + 1).trim());
    }
  }
  return sections;
};

/**
 * The profiles Firefox's `profiles.ini` lists: each one's name, and its
 * folder, relative to the list's own folder or absolute as the list says.
 */
export const firefoxProfilesIn = (
  ini: string,
): ReadonlyArray<{ readonly name: string; readonly path: string; readonly relative: boolean }> =>
  iniSections(ini).flatMap(({ name, keys }) => {
    const path = keys.get("Path");
    if (!/^Profile\d+$/.test(name) || path === undefined || path === "") return [];
    return [{ name: keys.get("Name") ?? path, path, relative: keys.get("IsRelative") !== "0" }];
  });

/** The profiles of every browser found on this computer, in the order the browsers come. */
export const findProfiles = Effect.fn("BrowserImport.findProfiles")(function* (places: Places) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const exists = (file: string) => fs.exists(file).pipe(Effect.orElseSucceed(() => false));
  const read = (file: string) => fs.readFileString(file).pipe(Effect.option);
  const found: Array<FoundProfile> = [];
  for (const { browser, folder } of chromiumFolders(places, path.join)) {
    const listed = Option.match(yield* read(path.join(folder, "Local State")), {
      onNone: () => [],
      onSome: chromiumProfilesIn,
    });
    // A browser that never listed its profiles keeps only its first.
    const profiles = listed.length > 0 ? listed : [{ folder: "Default", name: "" }];
    for (const profile of profiles) {
      const at = path.join(folder, profile.folder);
      if ((yield* exists(path.join(at, "History"))) || (yield* exists(path.join(at, "Bookmarks"))))
        found.push({ browser, name: profile.name, folder: at });
    }
  }
  for (const folder of firefoxFolders(places, path.join)) {
    const ini = yield* read(path.join(folder, "profiles.ini"));
    if (Option.isNone(ini)) continue;
    for (const profile of firefoxProfilesIn(ini.value)) {
      const at = profile.relative ? path.join(folder, profile.path) : profile.path;
      if (yield* exists(path.join(at, "places.sqlite")))
        found.push({ browser: "firefox", name: profile.name, folder: at });
    }
  }
  return found;
});
