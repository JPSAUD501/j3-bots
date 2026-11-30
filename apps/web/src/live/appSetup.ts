// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  AppPairingLink,
  normalizePairingCode,
  PairingCode,
  type PairingLinkTarget,
} from "@j3-bots/contracts";
import { AppVersion, releaseFile, releasePage } from "@j3-bots/desktop-bridge";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

// Setting up an app from the web: a link that opens the desktop app or the
// Android app with a server and a pairing code (`AppPairingLink`), which the
// app asks the operator about before it connects, and the release files that
// install it where it is not installed yet (docs/operations/releasing.md).

/** The system a browser runs on, as far as which app it can install goes. */
export type SetupSystem = "windows" | "mac" | "linux" | "android" | "other";

/**
 * The system `userAgent` names. Android names Linux too, so it is read first;
 * an iPhone or an iPad has no app to install.
 */
export const setupSystem = (userAgent: string): SetupSystem =>
  /Android/.test(userAgent)
    ? "android"
    : /iPhone|iPad|iPod/.test(userAgent)
      ? "other"
      : /Windows/.test(userAgent)
        ? "windows"
        : /Mac OS X|Macintosh/.test(userAgent)
          ? "mac"
          : /Linux|X11/.test(userAgent)
            ? "linux"
            : "other";

/** The link scheme the apps of a build take, and the Android app's id in it (apps/mobile/app.config.ts). */
export interface AppIds {
  readonly scheme: string;
  readonly androidPackage: string;
}

/**
 * The apps a release publishes, or, for a development build of the web
 * client, the development builds of the apps, which take their own links.
 */
export const APP_IDS: AppIds = import.meta.env.DEV
  ? { scheme: "j3bots-dev", androidPackage: "dev.j3bots.mobile.dev" }
  : { scheme: "j3bots", androidPackage: "dev.j3bots.mobile" };

/** The path of the page that sets up the Android app on a phone, with the code as the fragment. */
export const ANDROID_SETUP_PATH = "/setup/android";

/** The link that opens the desktop app to pair with `target`: `<scheme>://pair?server=…#<code>`. */
export const desktopSetupLink = (ids: AppIds, target: PairingLinkTarget): string =>
  Schema.encodeSync(AppPairingLink(ids.scheme))(target);

/**
 * The page a phone opens to set up the Android app with `target`, from a QR
 * code: the server's address at `/setup/android`, with the code as the
 * fragment, which never reaches the server.
 */
export const androidSetupPage = ({ server, code }: PairingLinkTarget): string =>
  `${server}${ANDROID_SETUP_PATH}#${code}`;

/**
 * The link that opens the Android app to pair with `target`, from a phone's
 * browser: the app's pairing link in Chrome's `intent:` form, for the app's
 * own package, so no other app takes it, and with the setup page to go to
 * where the app is not installed, instead of a store. Android reads the
 * part before the last `#` as the link, so the code stays its fragment.
 */
export const androidSetupLink = (ids: AppIds, target: PairingLinkTarget): string => {
  const link = desktopSetupLink(ids, target);
  const fallback = encodeURIComponent(androidSetupPage(target));
  return `intent:${link.slice(ids.scheme.length + 1)}#Intent;scheme=${ids.scheme};package=${ids.androidPackage};S.browser_fallback_url=${fallback};end`;
};

/** A file to download, named as the release names it, and what it is for in a few words. */
export interface Download {
  readonly url: string;
  /** Which of a system's files it is, where the system has more than one. */
  readonly kind: "appimage" | "deb" | "apple-silicon" | "intel" | "installer" | "apk";
}

const decodeVersion = Schema.decodeUnknownOption(AppVersion);

/**
 * The app files of the release that carries `version`, the server's, for
 * `system`, best first: the apps of the server's own release always speak
 * its protocol, and update themselves from there. None for a system with no
 * app, or a version that is not a release's.
 */
export const appDownloads = (
  version: string,
  system: SetupSystem,
): ReadonlyArray<Download> =>
  Option.match(decodeVersion(version), {
    onNone: () => [],
    onSome: (release) => {
      const file = (name: string, kind: Download["kind"]): Download => ({
        url: releaseFile(release, name),
        kind,
      });
      switch (system) {
        case "linux":
          return [
            file("J3-Bots-x86_64.AppImage", "appimage"),
            file(`j3-bots_${release}_amd64.deb`, "deb"),
          ];
        case "mac":
          return [
            file(`J3-Bots-${release}-arm64-unsigned.dmg`, "apple-silicon"),
            file(`J3-Bots-${release}-x64-unsigned.dmg`, "intel"),
          ];
        case "windows":
          return [file(`J3-Bots-Setup-${release}-unsigned.exe`, "installer")];
        case "android":
          return [file(`j3-bots-${release}-android-arm64.apk`, "apk")];
        case "other":
          return [];
      }
    },
  });

/** The page of every file of the release that carries `version`, or of every release when it is none. */
export const releaseFilesPage = (version: string): string =>
  Option.match(decodeVersion(version), {
    onNone: () => "https://github.com/JPSAUD501/j3-bots/releases",
    onSome: releasePage,
  });

const decodeCode = Schema.decodeUnknownOption(PairingCode);

/**
 * The code the Android setup page was opened with (`<origin>/setup/android#<code>`,
 * from a QR code or from the app's link where the app is not installed), or
 * null. The page stays, without its fragment, so the code leaves the address
 * bar and the tab's history; a fragment that is not a code is dropped too.
 */
export function takeAndroidSetupCode(
  href: string,
  history: Pick<History, "state" | "replaceState">,
): PairingCode | null {
  const url = new URL(href);
  if (url.pathname !== ANDROID_SETUP_PATH) return null;
  const code = Option.getOrNull(decodeCode(normalizePairingCode(url.hash.slice(1))));
  if (url.hash !== "" || url.search !== "") {
    url.hash = "";
    url.search = "";
    history.replaceState(history.state, "", url.href);
  }
  return code;
}
