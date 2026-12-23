// SPDX-License-Identifier: AGPL-3.0-or-later
import { MAX_SCREEN_SPEECH_SECONDS, SCREEN_SPEECH_RATE } from "@j3-bots/contracts";
import { describe, expect, it } from "vite-plus/test";
import { makePhrases, makeVoiceFinder } from "./utterance";

const PIECE = 0.1;
/** A tenth of a second of sound this loud. */
const sound = (amplitude: number) =>
  Float32Array.from(
    { length: SCREEN_SPEECH_RATE * PIECE },
    (_, at) => amplitude * Math.sin((at * 2 * Math.PI * 200) / SCREEN_SPEECH_RATE),
  );
const QUIET = 0.002;
const FAN = 0.02;
const VOICE = 0.25;

/** A microphone: what it hears for so long, and the seconds each phrase it cut meanwhile lasts. */
const microphone = () => {
  const voiced = makeVoiceFinder();
  const phrases = makePhrases();
  return {
    rest: () => phrases.rest(),
    hear: (amplitude: number, seconds: number) =>
      Array.from({ length: Math.round(seconds / PIECE) }, () => sound(amplitude)).flatMap(
        (piece) => {
          const phrase = phrases.take(piece, voiced(piece));
          return phrase === null ? [] : [phrase.length / SCREEN_SPEECH_RATE];
        },
      ),
  };
};

describe("what a person says to a bot on the screen, cut into phrases", () => {
  it("is cut where they pause and not where they draw breath, in a noisy room too", () => {
    for (const room of [QUIET, FAN]) {
      const heard = microphone();
      expect(heard.hear(room, 2)).toEqual([]);
      expect(heard.hear(VOICE, 1.5)).toEqual([]);
      expect(heard.hear(room, 0.4)).toEqual([]);
      expect(heard.hear(VOICE, 1)).toEqual([]);
      // With a little from before the first word, and the pause that ended it.
      expect(heard.hear(room, 3)).toEqual([expect.closeTo(0.3 + 1.5 + 0.4 + 1 + 0.6)]);
      expect(heard.rest()).toBeNull();
    }
  });

  it("is nothing for the room alone, or a knock in it", () => {
    const heard = microphone();
    expect(heard.hear(FAN, 10)).toEqual([]);
    expect(heard.hear(VOICE, 0.1)).toEqual([]);
    expect(heard.hear(FAN, 2)).toEqual([]);
    expect(heard.rest()).toBeNull();
  });

  it("is cut at the longest a recording may be, and its end still counts", () => {
    const heard = microphone();
    // Someone who never stops: a voice with the shortest of pauses.
    const cut = Array.from({ length: (MAX_SCREEN_SPEECH_SECONDS + 1) * 2 }, () => [
      ...heard.hear(QUIET, 0.1),
      ...heard.hear(VOICE, 0.4),
    ]).flat();
    expect(cut).toEqual([MAX_SCREEN_SPEECH_SECONDS]);
    expect(heard.rest()?.length).toBeGreaterThan(0);
  });
});
