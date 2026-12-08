// SPDX-License-Identifier: AGPL-3.0-or-later
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import {
  browserCandidates,
  findBrowser,
  launchArguments,
  otherBrowserFor,
  webPageAddress,
} from "./otherBrowser.ts";

const posix = { join: (...parts: ReadonlyArray<string>) => parts.join("/") };
const windows = { join: (...parts: ReadonlyArray<string>) => parts.join("\\") };

describe("where the other browser is looked for", () => {
  it("on Windows: Chrome for every user, then for this one, then Edge the same way", () => {
    assert.deepStrictEqual(
      browserCandidates(
        "win32",
        {
          ProgramFiles: "C:\\Program Files",
          "ProgramFiles(x86)": "C:\\Program Files (x86)",
          LOCALAPPDATA: "C:\\Users\\ana\\AppData\\Local",
        },
        windows,
      ),
      [
        { kind: "chrome", path: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" },
        {
          kind: "chrome",
          path: "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
        },
        {
          kind: "chrome",
          path: "C:\\Users\\ana\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe",
        },
        { kind: "edge", path: "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe" },
        { kind: "edge", path: "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe" },
        {
          kind: "edge",
          path: "C:\\Users\\ana\\AppData\\Local\\Microsoft\\Edge\\Application\\msedge.exe",
        },
      ],
    );
  });

  it("on macOS: the system's Applications, then the person's", () => {
    assert.deepStrictEqual(browserCandidates("darwin", { HOME: "/Users/ana" }, posix), [
      { kind: "chrome", path: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" },
      {
        kind: "chrome",
        path: "/Users/ana/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      },
      { kind: "edge", path: "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge" },
      {
        kind: "edge",
        path: "/Users/ana/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
      },
    ]);
  });

  it("on Linux: each name on the path, the stable Chrome first, skipping empty folders", () => {
    assert.deepStrictEqual(
      browserCandidates("linux", { PATH: "/usr/local/bin::/usr/bin" }, posix).slice(0, 4),
      [
        { kind: "chrome", path: "/usr/local/bin/google-chrome-stable" },
        { kind: "chrome", path: "/usr/bin/google-chrome-stable" },
        { kind: "chrome", path: "/usr/local/bin/google-chrome" },
        { kind: "chrome", path: "/usr/bin/google-chrome" },
      ],
    );
    assert.deepStrictEqual(browserCandidates("linux", {}, posix), []);
  });

  it.effect("finds the first that is a file, past what is missing or a folder", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped();
      const folder = path.join(dir, "google-chrome-stable");
      yield* fs.makeDirectory(folder);
      const edge = path.join(dir, "microsoft-edge");
      yield* fs.writeFileString(edge, "");
      const found = yield* findBrowser([
        { kind: "chrome", path: path.join(dir, "google-chrome") },
        { kind: "chrome", path: folder },
        { kind: "edge", path: edge },
      ]);
      assert.deepStrictEqual(found, { kind: "edge", path: edge });
      assert.isNull(yield* findBrowser([{ kind: "chrome", path: folder }]));
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});

describe("which browser a tab's page may go on in", () => {
  const chrome = { kind: "chrome", path: "/usr/bin/google-chrome" } as const;

  it("is the one found, for a private tab too", () => {
    assert.strictEqual(
      otherBrowserFor({ found: chrome, private: true, appIsDefault: "yes" }),
      "chrome",
    );
  });

  it("is the system's default without one found, unless this app is it", () => {
    assert.strictEqual(
      otherBrowserFor({ found: null, private: false, appIsDefault: "no" }),
      "default",
    );
    assert.strictEqual(
      otherBrowserFor({ found: null, private: false, appIsDefault: "unknown" }),
      "default",
    );
    assert.isNull(otherBrowserFor({ found: null, private: false, appIsDefault: "yes" }));
  });

  it("is none for a private tab without one found: the default browser has no private window to ask for", () => {
    assert.isNull(otherBrowserFor({ found: null, private: true, appIsDefault: "no" }));
  });
});

describe("what the other browser is handed", () => {
  it("is only a whole web address with no user name or password", () => {
    assert.strictEqual(
      webPageAddress("https://films.example/watch?v=1#t=2"),
      "https://films.example/watch?v=1#t=2",
    );
    assert.strictEqual(webPageAddress("http://films.example"), "http://films.example/");
    assert.isNull(webPageAddress("file:///etc/passwd"));
    assert.isNull(webPageAddress("javascript:alert(1)"));
    assert.isNull(webPageAddress("j3bots://browser/newtab"));
    assert.isNull(webPageAddress("https://ana:secret@films.example/"));
    assert.isNull(webPageAddress("not an address"));
  });

  it("ends the switches before the address, and asks for a private window for a private tab", () => {
    assert.deepStrictEqual(launchArguments("chrome", "https://films.example/", false), [
      "--",
      "https://films.example/",
    ]);
    assert.deepStrictEqual(launchArguments("chrome", "https://films.example/", true), [
      "--incognito",
      "--",
      "https://films.example/",
    ]);
    assert.deepStrictEqual(launchArguments("edge", "https://films.example/", true), [
      "--inprivate",
      "--",
      "https://films.example/",
    ]);
  });
});
