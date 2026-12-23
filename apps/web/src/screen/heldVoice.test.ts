// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vite-plus/test";
import { HeldVoice } from "./heldVoice";

const RATE = 16_000;
/** What an AudioWorklet is given at a time. */
const BLOCK = 128;

/** Gives `voice` a sound of `seconds`, a tone or a room's hush, and returns what it lets out. */
const through = (voice: HeldVoice, amplitude: number, seconds: number) => {
  const blocks = Math.round((seconds * RATE) / BLOCK);
  const heard: Array<number> = [];
  for (let block = 0; block < blocks; block++) {
    const out = new Float32Array(BLOCK);
    voice.pass(
      Float32Array.from(
        { length: BLOCK },
        (_, at) => amplitude * Math.sin((block * BLOCK + at) / 5),
      ),
      out,
    );
    heard.push(...out);
  }
  return heard;
};
const loud = (heard: ReadonlyArray<number>) =>
  heard.filter((sample) => Math.abs(sample) > 0.05).length / heard.length;

describe("what is said before anything hears it", () => {
  it("is given from its first word, and is caught up with over the silences", () => {
    const voice = new HeldVoice(RATE);
    expect(loud(through(voice, 0.001, 2))).toBe(0);
    expect(loud(through(voice, 0.3, 1))).toBe(0);
    through(voice, 0.001, 2);
    voice.play();
    // The lead before the word is short, and then the whole second of it comes.
    const heard = through(voice, 0.001, 1.6);
    expect(loud(heard.slice(0, 0.2 * RATE))).toBe(0);
    expect(loud(heard.slice(0.35 * RATE, 1.25 * RATE))).toBeGreaterThan(0.8);
    expect(voice.behind).toBe(false);
    // What is said now is heard now.
    expect(loud(through(voice, 0.3, 0.2))).toBeGreaterThan(0.6);
  });
});
