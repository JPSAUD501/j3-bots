// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vite-plus/test";
import { settling } from "./screenSettling.ts";

const blank = new Uint8Array(100).fill(200);
/** The screen with a character typed on it: a few of its small copy's pixels, darker. */
const typed = Uint8Array.from(blank, (gray, at) => (at < 4 ? gray - 60 : gray));
/** The same screen, as a video encoder may give it twice. */
const noisy = Uint8Array.from(blank, (gray, at) => gray + (at % 2 === 0 ? 6 : -6));

describe("a picture of the screen after an action", () => {
  it("comes once the screen changed and then held still, a typed character being change enough", () => {
    const wait = settling(1000, true, blank);
    wait.saw(blank, 1033);
    wait.saw(typed, 1200);
    expect(wait.ready(1299)).toBe(false);
    expect(wait.ready(1300)).toBe(true);
  });

  it("waits again for each change that follows", () => {
    const wait = settling(1000, true, blank);
    wait.saw(typed, 1100);
    wait.saw(blank, 1190);
    expect(wait.ready(1200)).toBe(false);
    expect(wait.next()).toBe(1290);
  });

  it("does not wait long when the action changed nothing, whatever the encoder's noise", () => {
    const wait = settling(1000, true, blank);
    wait.saw(noisy, 1100);
    expect(wait.ready(1399)).toBe(false);
    expect(wait.ready(1400)).toBe(true);
  });

  it("is given in the end of a screen that never holds still", () => {
    const wait = settling(1000, true, blank);
    for (let at = 1033; at < 2500; at += 33) {
      wait.saw(at % 2 === 0 ? blank : typed, at);
      expect(wait.ready(at)).toBe(false);
    }
    expect(wait.ready(2500)).toBe(true);
  });

  it("takes no change of the app's own bar for the screen's, as it grows and moves", () => {
    const own = { columns: 10, x: 0, y: 0, width: 0.2, height: 0.1 };
    const wait = settling(1000, true, blank.slice(), own);
    wait.saw(typed.slice(), 1100, { ...own, width: 0.4 });
    expect(wait.next()).toBe(1400);
    wait.saw(blank.slice(), 1200, own);
    expect(wait.next()).toBe(1400);
    wait.saw(new Uint8Array(100).fill(90), 1250, own);
    expect(wait.next()).toBe(1350);
  });

  it("takes a change captured before the action as how the screen was, not as its answer", () => {
    const wait = settling(1000, true, blank);
    wait.saw(typed, 990);
    wait.saw(typed, 1040);
    expect(wait.next()).toBe(1400);
  });
});

describe("a picture of the screen as it is now", () => {
  it("is one captured after it was asked for", () => {
    const wait = settling(1000, false, null);
    wait.saw(blank, 990);
    expect(wait.ready(1010)).toBe(false);
    wait.saw(blank, 1020);
    expect(wait.ready(1021)).toBe(true);
  });

  it("is the newest one when the screen is still and the system sends no other", () => {
    const wait = settling(1000, false, null);
    expect(wait.ready(1079)).toBe(false);
    expect(wait.ready(1080)).toBe(true);
  });
});
