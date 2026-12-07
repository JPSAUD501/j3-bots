// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { ServerOrigin } from "@j3-bots/desktop-bridge";
import * as Schema from "effect/Schema";
import { decodeSettings, leftComputerLink, type Settings } from "./settings.ts";

const origin = Schema.decodeUnknownSync(ServerOrigin);
const home = origin("https://bots.example.test");
const other = origin("https://other.example.test");
const local = origin("http://127.0.0.1:43130");

/** The app connected to `home`, with bots using this computer from there. */
const settingsOf = (patch: Partial<Settings>): Settings => {
  const { settings } = decodeSettings("{}");
  return { ...settings, mode: "remote", server: home, ...patch };
};

describe("the server bots use this computer from", () => {
  it("is owed nothing while the app stays on it", () => {
    const before = settingsOf({});
    const staying = settingsOf({ windowTitle: false });
    assert.strictEqual(leftComputerLink(before, staying), staying);
  });

  it("is owed the bye once the person turns it off", () => {
    const off = settingsOf({ computerLink: { off: true, byeTo: null } });
    assert.deepStrictEqual(leftComputerLink(settingsOf({}), off).computerLink, {
      off: true,
      byeTo: home,
    });
  });

  it("is owed the bye once the app changes server, forgets it, or runs the bots itself, with bots still on", () => {
    const leaving: ReadonlyArray<Partial<Settings>> = [
      { server: other },
      { server: null },
      { mode: "local", server: local },
    ];
    for (const patch of leaving) {
      assert.deepStrictEqual(leftComputerLink(settingsOf({}), settingsOf(patch)).computerLink, {
        off: false,
        byeTo: home,
      });
    }
  });

  it("is owed nothing when bots did not use the computer", () => {
    const off = { off: true, byeTo: null };
    const after = settingsOf({ server: other, computerLink: off });
    assert.strictEqual(leftComputerLink(settingsOf({ computerLink: off }), after), after);
  });
});

describe("whether bots may use this computer, as 0.21 kept it", () => {
  const read = (computerLink: unknown) =>
    decodeSettings(JSON.stringify({ server: home, computerLink })).settings.computerLink;

  it("is on where it was on, and where it was never set up", () => {
    assert.deepStrictEqual(read({ on: home, folders: ["/home/lia/notes"], byeTo: null }), {
      off: false,
      byeTo: null,
    });
    assert.deepStrictEqual(read({ on: null, folders: [], byeTo: other }), {
      off: false,
      byeTo: other,
    });
  });

  it("stays off where the person set it up with folders and turned it off", () => {
    assert.deepStrictEqual(read({ on: null, folders: ["/home/lia/notes"], byeTo: null }), {
      off: true,
      byeTo: null,
    });
  });

  it("is on in settings from before the computer link", () => {
    assert.deepStrictEqual(decodeSettings(JSON.stringify({ server: home })).settings.computerLink, {
      off: false,
      byeTo: null,
    });
  });
});

describe("the browser's home", () => {
  it("is a new tab, with no button, until the person sets it", () => {
    assert.deepStrictEqual(decodeSettings(JSON.stringify({ server: home })).settings.browserHome, {
      button: false,
      page: null,
    });
  });

  it("keeps the person's button and address, and drops only a home it cannot read", () => {
    const kept = decodeSettings(
      JSON.stringify({ server: home, browserHome: { button: true, page: "example.com" } }),
    );
    assert.deepStrictEqual(kept.settings.browserHome, { button: true, page: "example.com" });
    const unread = decodeSettings(JSON.stringify({ server: home, browserHome: { button: "yes" } }));
    assert.deepStrictEqual(unread.settings.browserHome, { button: false, page: null });
    assert.deepStrictEqual(unread.dropped, ["browserHome"]);
    assert.strictEqual(unread.settings.server, home);
  });
});
