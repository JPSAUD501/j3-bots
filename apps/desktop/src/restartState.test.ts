// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import {
  pageToRestore,
  RESTORE_WITHIN_MS,
  type RestartState,
  toRestore,
  updatedReport,
} from "./restartState.ts";

const ORIGIN = "j3bots://app";
const STARTED = 1_800_000_000_000;

const state: RestartState = {
  installStartedAt: STARTED,
  main: "shown",
  asked: false,
  page: "/bots/bot_1",
  browser: false,
  appWindows: [],
  update: {
    from: "0.24.0",
    to: "0.25.0",
    automatic: true,
    downloadSeconds: 31,
    verifySeconds: 2,
  },
};

describe("what a restart into an update brings back", () => {
  it("brings back the conversation, room, pair or app the main window showed, and only those", () => {
    assert.strictEqual(pageToRestore(`${ORIGIN}/bots/bot_1`, ORIGIN), "/bots/bot_1");
    assert.strictEqual(pageToRestore(`${ORIGIN}/rooms/room_2?x=1#end`, ORIGIN), "/rooms/room_2");
    assert.strictEqual(pageToRestore(`${ORIGIN}/pairs/bot_1/bot_2`, ORIGIN), "/pairs/bot_1/bot_2");
    assert.strictEqual(pageToRestore(`${ORIGIN}/apps/`, ORIGIN), "/apps");
    for (const elsewhere of [
      `${ORIGIN}/gallery`,
      `${ORIGIN}/setup/android`,
      `${ORIGIN}/bots/bot_1/more`,
      "https://example.com/bots/bot_1",
      "about:blank",
      "",
    ]) {
      assert.strictEqual(pageToRestore(elsewhere, ORIGIN), "/", elsewhere);
    }
  });

  it("is taken only by a launch right after the install began", () => {
    assert.strictEqual(toRestore(state, STARTED + 40_000), state);
    assert.isNull(toRestore(state, STARTED + RESTORE_WITHIN_MS));
    // A clock that went back cannot say how long ago it was.
    assert.isNull(toRestore(state, STARTED - 1));
  });

  it("tells the update once the new version runs, with how long the restart took", () => {
    assert.deepStrictEqual(updatedReport(state, "0.25.0", STARTED + 41_600), {
      from: "0.24.0",
      to: "0.25.0",
      automatic: true,
      downloadSeconds: 31,
      verifySeconds: 2,
      restartSeconds: 42,
    });
    // The install failed: the old version runs again, and nothing was updated.
    assert.isNull(updatedReport(state, "0.24.0", STARTED + 41_600));
  });
});
