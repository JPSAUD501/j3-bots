// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import type { Thing } from "./hands/hands.ts";
import { aimedAt, carefulOf, merged, placedOf } from "./things.ts";

/** A thing 100 by 20, by its corner. */
const thing = (name: string, x: number, y: number, leads = true): Thing => ({
  name,
  leads,
  area: { x, y, width: 100, height: 20 },
});
/** A screen as large as its picture. */
const screen = { x: 0, y: 0, width: 1000, height: 800 };
const onPicture = (things: ReadonlyArray<Thing>) => placedOf(things, screen, screen);
const none = new Set<string>();

describe("what can be pressed, by name", () => {
  it("is one thing when a row holds only its link, and no one's when two have the name", () => {
    const row: Thing = { ...thing("Orders", 0, 0), area: { x: 0, y: 0, width: 300, height: 40 } };
    const placed = onPicture([
      row,
      thing("Orders (3)", 10, 10),
      thing("Edit", 0, 100),
      thing("Edit", 0, 200),
    ]);
    assert.deepStrictEqual(merged(placed, [], none), [
      { name: "Orders", at: { x: 60, y: 20 } },
      { name: "Edit", at: null },
    ]);
  });

  it("leaves out what is on another screen, which the bot is shown no picture of", () => {
    const placed = onPicture([thing("Re: your salary", 1_200, 0), thing("Orders", 950, 0)]);
    assert.deepStrictEqual(merged(placed, [], none), [{ name: "Orders", at: null }]);
  });

  it("has a button wait for the model, and is pressed in its middle once it gives a place", () => {
    const placed = onPicture([thing("Don't save", 0, 0, false)]);
    assert.deepStrictEqual(merged(placed, [], none), [{ name: "Don't save", at: null }]);
    assert.deepStrictEqual(merged(placed, [{ name: "Don't Save", at: { x: 70, y: 4 } }], none), [
      { name: "Don't Save", at: { x: 50, y: 10 } },
    ]);
  });

  it("leaves a click of the model's where it is when the thing of that name is another", () => {
    const placed = onPicture([thing("Close", 100, 0)]);
    assert.deepStrictEqual(aimedAt({ x: 150, y: 40 }, "Close", placed), { x: 150, y: 40 });
  });

  it("keeps what needs care without a place on the next picture, until the model gives one", () => {
    const placed = onPicture([thing("Empty the bin", 0, 0)]);
    const careful = carefulOf(none, [{ name: "Empty the bin", at: null }]);
    assert.deepStrictEqual(merged(placed, [], careful), [{ name: "Empty the bin", at: null }]);
    const placeGiven = carefulOf(careful, [{ name: "Empty the bin", at: { x: 1, y: 1 } }]);
    assert.deepStrictEqual(merged(placed, [], placeGiven), [
      { name: "Empty the bin", at: { x: 50, y: 10 } },
    ]);
  });
});
