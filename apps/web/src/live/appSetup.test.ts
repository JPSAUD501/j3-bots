// SPDX-License-Identifier: AGPL-3.0-or-later
import { AppPairingLink, PairingCode, ServerOrigin } from "@j3-bots/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";
import {
  type AppIds,
  androidSetupLink,
  androidSetupPage,
  appDownloads,
  desktopSetupLink,
  setupSystem,
} from "./appSetup";
import { takeAndroidSetupCode } from "./pairingLink";

const IDS: AppIds = { scheme: "j3bots", androidPackage: "dev.j3bots.mobile" };
const target = {
  server: ServerOrigin.make("http://192.0.2.10:3737"),
  code: PairingCode.make("7KQ2M9XH4D"),
};

/**
 * What Android makes of an `intent:` link (Intent.parseUri): the extras after
 * the last `#`, and before it the app's link, with the scheme the extras name
 * in front of it.
 */
const androidReads = (link: string) => {
  const last = link.lastIndexOf("#");
  const extras = new Map(
    link
      .slice(last + "#Intent;".length)
      .split(";")
      .flatMap((part) => {
        const at = part.indexOf("=");
        return at < 0 ? [] : [[part.slice(0, at), part.slice(at + 1)] as const];
      }),
  );
  return {
    data: `${extras.get("scheme")}:${link.slice("intent:".length, last)}`,
    package: extras.get("package"),
    fallback: decodeURIComponent(extras.get("S.browser_fallback_url") ?? ""),
  };
};

describe("the links that set an app up", () => {
  it("open the desktop app at a pairing link it reads back", () => {
    const link = desktopSetupLink(IDS, target);
    expect(link.startsWith("j3bots://pair?")).toBe(true);
    expect(Schema.decodeSync(AppPairingLink(IDS.scheme))(link)).toEqual(target);
  });

  it("hand the Android app the same pairing link, code and all, and no other app", () => {
    const read = androidReads(androidSetupLink(IDS, target));
    expect(read.data).toBe(desktopSetupLink(IDS, target));
    expect(Schema.decodeSync(AppPairingLink(IDS.scheme))(read.data)).toEqual(target);
    expect(read.package).toBe(IDS.androidPackage);
  });

  it("send a phone without the app to the setup page, with the code as its fragment", () => {
    const read = androidReads(androidSetupLink(IDS, target));
    expect(read.fallback).toBe("http://192.0.2.10:3737/setup/android#7KQ2M9XH4D");
    expect(read.fallback).toBe(androidSetupPage(target));
  });
});

describe("the app files offered", () => {
  it("are the release's own files for the browser's system, best first", () => {
    const folder = "https://github.com/JPSAUD501/j3-bots/releases/download/v0.21.0/";
    expect(appDownloads("0.21.0", "linux")).toEqual([
      { url: `${folder}J3-Bots-x86_64.AppImage`, kind: "appimage" },
      { url: `${folder}j3-bots_0.21.0_amd64.deb`, kind: "deb" },
    ]);
    expect(appDownloads("0.21.0", "android")).toEqual([
      { url: `${folder}j3-bots-0.21.0-android-arm64.apk`, kind: "apk" },
    ]);
    expect(appDownloads("0.21.0", "windows").map((file) => file.kind)).toEqual(["installer"]);
    expect(appDownloads("0.21.0", "mac").map((file) => file.kind)).toEqual([
      "apple-silicon",
      "intel",
    ]);
  });

  it("are none for a system with no app, or a version no release carries", () => {
    expect(appDownloads("0.21.0", "other")).toEqual([]);
    expect(appDownloads("dev", "linux")).toEqual([]);
  });

  it("follow the system a browser names, Android before the Linux it also names", () => {
    expect(
      setupSystem("Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/131.0"),
    ).toBe("android");
    expect(setupSystem("Mozilla/5.0 (X11; Linux x86_64) Gecko/20100101 Firefox/133.0")).toBe(
      "linux",
    );
    expect(setupSystem("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0")).toBe("windows");
    expect(setupSystem("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15")).toBe(
      "mac",
    );
    expect(
      setupSystem("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) Safari/604.1"),
    ).toBe("other");
  });
});

describe("the Android setup page's code", () => {
  const history = () => {
    const replaced: Array<string> = [];
    return {
      replaced,
      history: {
        state: null,
        replaceState: (_state: unknown, _unused: string, url?: string | URL | null) => {
          replaced.push(String(url));
        },
      },
    };
  };

  it("is read from the fragment, which then leaves the address bar", () => {
    const page = history();
    expect(
      takeAndroidSetupCode("http://192.0.2.10:3737/setup/android#7kq2-m9xh-4d", page.history),
    ).toBe("7KQ2M9XH4D");
    expect(page.replaced).toEqual(["http://192.0.2.10:3737/setup/android"]);
  });

  it("is none for a fragment that is not a code, which leaves all the same", () => {
    const page = history();
    expect(takeAndroidSetupCode("http://192.0.2.10:3737/setup/android#hello", page.history)).toBe(
      null,
    );
    expect(page.replaced).toEqual(["http://192.0.2.10:3737/setup/android"]);
  });

  it("is not looked for on another page", () => {
    const page = history();
    expect(takeAndroidSetupCode("http://192.0.2.10:3737/pair#7KQ2M9XH4D", page.history)).toBe(
      null,
    );
    expect(page.replaced).toEqual([]);
  });
});
