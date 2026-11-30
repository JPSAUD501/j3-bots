// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { APP_WINDOW_PLACES, keptPlaces, oneEach, placeOf } from "./appWindowPlace.ts";

const at = (x: number) => ({ x, y: 40, width: 480, height: 720, maximized: false });

describe("an app's own window", () => {
  it("is one per app: asked again, the app's window is the one already open", () => {
    const windows = oneEach<{ readonly app: string }>();
    const first = windows.open("bot-app:a", () => ({ app: "a" }));
    const again = windows.open("bot-app:a", () => ({ app: "a, again" }));
    const other = windows.open("bot-app:b", () => ({ app: "b" }));
    assert.isTrue(first.made);
    assert.isFalse(again.made);
    assert.strictEqual(again.window, first.window);
    assert.isTrue(other.made);
    assert.lengthOf(windows.all(), 2);
  });

  it("is made again once it closed, and a late close leaves the newer window be", () => {
    const windows = oneEach<{ readonly made: number }>();
    const first = windows.open("bot-app:a", () => ({ made: 1 })).window;
    windows.closed("bot-app:a", first);
    const second = windows.open("bot-app:a", () => ({ made: 2 }));
    assert.isTrue(second.made);
    // The first one's close, heard again, is not the second's.
    windows.closed("bot-app:a", first);
    assert.isFalse(windows.open("bot-app:a", () => ({ made: 3 })).made);
  });

  it("opens where that app's window last closed", () => {
    const places = keptPlaces(keptPlaces([], "bot-app:a", at(10)), "bot-app:b", at(600));
    assert.deepStrictEqual(placeOf(places, "bot-app:a"), at(10));
    assert.deepStrictEqual(placeOf(keptPlaces(places, "bot-app:a", at(90)), "bot-app:a"), at(90));
    assert.isNull(placeOf(places, "bot-app:c"));
  });

  it("keeps the places of the apps closed latest, letting the oldest go", () => {
    let places = keptPlaces([], "bot-app:oldest", at(0));
    for (let n = 1; n < APP_WINDOW_PLACES; n += 1)
      places = keptPlaces(places, `bot-app:${n}`, at(n));
    // Closed again, the oldest is the latest, and the next oldest goes in its place.
    places = keptPlaces(places, "bot-app:oldest", at(5));
    places = keptPlaces(places, "bot-app:new", at(7));
    assert.lengthOf(places, APP_WINDOW_PLACES);
    assert.deepStrictEqual(placeOf(places, "bot-app:oldest"), at(5));
    assert.isNull(placeOf(places, "bot-app:1"));
    assert.deepStrictEqual(placeOf(places, "bot-app:new"), at(7));
  });
});
