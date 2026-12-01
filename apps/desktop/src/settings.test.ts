// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { ServerOrigin } from "@j3-bots/desktop-bridge";
import * as Schema from "effect/Schema";
import { decodeSettings, leftComputerLink, type Settings } from "./settings.ts";

const origin = Schema.decodeUnknownSync(ServerOrigin);
const home = origin("https://bots.example.test");
const other = origin("https://other.example.test");
const local = origin("http://127.0.0.1:43130");

/** The app connected to `server`, with bots let use this computer from `on`. */
const settingsOf = (patch: Partial<Settings>): Settings => {
  const { settings } = decodeSettings("{}");
  return {
    ...settings,
    mode: "remote",
    server: home,
    computerLink: { on: home, folders: ["/home/lia/notes"], byeTo: null },
    ...patch,
  };
};

describe("leaving the server bots use this computer from", () => {
  it("keeps the link on while the app stays on that server", () => {
    const staying = settingsOf({});
    assert.strictEqual(leftComputerLink(staying), staying);
  });

  it("turns it off there, owing the bye, once the app changes server or forgets it", () => {
    for (const server of [other, null]) {
      assert.deepStrictEqual(leftComputerLink(settingsOf({ server })).computerLink, {
        on: null,
        folders: ["/home/lia/notes"],
        byeTo: home,
      });
    }
  });

  it("turns it off there once the bots run on this computer instead", () => {
    const left = leftComputerLink(settingsOf({ mode: "local", server: local }));
    assert.deepStrictEqual(left.computerLink, {
      on: null,
      folders: ["/home/lia/notes"],
      byeTo: home,
    });
  });

  it("changes nothing when bots may not use the computer", () => {
    const off = settingsOf({ server: other, computerLink: { on: null, folders: [], byeTo: null } });
    assert.strictEqual(leftComputerLink(off), off);
  });
});
