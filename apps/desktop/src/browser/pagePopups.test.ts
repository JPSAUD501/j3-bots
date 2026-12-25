// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { popupPlace } from "./pagePopups.ts";

const place = (features: string) => popupPlace({ disposition: "new-window", features });

describe("where a page asks for its window to be", () => {
  it("reads the size and the place, by either name, however they are written", () => {
    assert.deepStrictEqual(place("popup, Width=500,height=600.5, left=-20,top=40,scrollbars=yes"), {
      width: 500,
      height: 600,
      x: -20,
      y: 40,
    });
    assert.deepStrictEqual(place("innerWidth=320 innerHeight=0 screenX=5"), {
      width: 320,
      height: null,
      x: 5,
      y: null,
    });
  });

  it("is a tab when it asked for no window of its own", () => {
    assert.isNull(popupPlace({ disposition: "foreground-tab", features: "noopener" }));
    // A link opened with Shift.
    assert.isNull(place(""));
  });
});
