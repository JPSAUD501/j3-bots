// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { inPage, onScreen, stripUnder, windowAt, type PageArea } from "./tabDrag.ts";

const STRIP = 40;
const left: PageArea<string> = {
  id: "left",
  content: { x: 0, y: 0, width: 800 },
  zoom: 1,
  strip: STRIP,
};
const right: PageArea<string> = {
  id: "right",
  content: { x: 900, y: 100, width: 800 },
  zoom: 1,
  strip: STRIP,
};
const zoomed: PageArea<string> = {
  id: "zoomed",
  content: { x: 100, y: 50, width: 1600 },
  zoom: 2,
  strip: STRIP,
};

describe("a tab dragged between the browser's windows", () => {
  it("places a page's pixels on the screen and back, at the page's zoom", () => {
    const point = onScreen(zoomed, { x: 30, y: 10 });
    assert.deepStrictEqual(point, { x: 160, y: 70 });
    assert.deepStrictEqual(inPage(zoomed, point), { x: 30, y: 10 });
  });

  it("finds the strip under the pointer, a little above and below it too, and never the page", () => {
    assert.strictEqual(stripUnder({ x: 1000, y: 120 }, [left, right])?.id, "right");
    assert.strictEqual(stripUnder({ x: 1000, y: 100 + STRIP + 10 }, [left, right])?.id, "right");
    assert.strictEqual(stripUnder({ x: 1000, y: 90 }, [left, right])?.id, "right");
    assert.isUndefined(stripUnder({ x: 1000, y: 100 + STRIP + 30 }, [left, right]));
    assert.isUndefined(stripUnder({ x: 850, y: 120 }, [left, right]));
  });

  it("reaches as far down as each window's own strip", () => {
    // 20 px below a 40 px strip is past its reach; 8 px taller, it is within.
    const below = { x: 1000, y: 100 + STRIP + 20 };
    assert.isUndefined(stripUnder(below, [right]));
    assert.strictEqual(stripUnder(below, [{ ...right, strip: STRIP + 8 }])?.id, "right");
  });

  it("counts a zoomed page's strip in its own pixels", () => {
    // 40 CSS pixels at twice the zoom: 80 of the screen's, from y 50.
    assert.strictEqual(stripUnder({ x: 500, y: 120 }, [zoomed])?.id, "zoomed");
    assert.isUndefined(stripUnder({ x: 500, y: 50 + 80 + 2 * 15 + 2 }, [zoomed]));
  });

  it("takes the window on top where two strips meet", () => {
    const under: PageArea<string> = { ...left, id: "under" };
    assert.strictEqual(stripUnder({ x: 10, y: 10 }, [left, under])?.id, "left");
  });

  it("puts a window where the pointer stays on the tab as it was taken", () => {
    assert.deepStrictEqual(windowAt({ x: 500, y: 300 }, { x: 120, y: 20 }, 1), { x: 380, y: 280 });
    assert.deepStrictEqual(windowAt({ x: 500, y: 300 }, { x: 120, y: 20 }, 1.5), {
      x: 320,
      y: 270,
    });
  });
});
