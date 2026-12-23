// SPDX-License-Identifier: AGPL-3.0-or-later
import { levelOf } from "@j3-bots/client-runtime/presentation";
import { MAX_SCREEN_SPEECH_SECONDS, SCREEN_SPEECH_RATE } from "@j3-bots/contracts";

// A voice told from the room it is in, and what it says cut where it pauses
// (decision 0195). Time is counted in the samples themselves.

/** How far back the room's own sound is read from, in seconds. */
const ROOM = 3;
/** How far above the room's sound a voice is, on the meter's scale (`levelOf`). */
const VOICE_ABOVE = 0.17;
/** The room is taken as no quieter and no louder than this, on the same scale. */
const QUIETEST_ROOM = 0.05;
const LOUDEST_ROOM = 0.42;

/** How long a silence ends a phrase, in seconds. */
const PAUSE = 0.6;
/** How much from before the voice a phrase begins with: its first sound is often too quiet to tell. */
const LEAD = 0.3;
/** How much voice there is in a phrase at least: less is a knock, or a key. */
const LEAST = 0.2;

const samplesIn = (seconds: number) => seconds * SCREEN_SPEECH_RATE;

/** Whether there is a voice in each next piece of a recording. */
export const makeVoiceFinder = (): ((piece: Float32Array) => boolean) => {
  /** The latest pieces' levels, whose quietest is the room. */
  let recent: ReadonlyArray<{ readonly level: number; readonly end: number }> = [];
  let length = 0;
  return (piece) => {
    length += piece.length;
    const level = levelOf(piece);
    recent = [...recent, { level, end: length }].filter(
      ({ end }) => end > length - samplesIn(ROOM),
    );
    const quietest = Math.min(...recent.map((one) => one.level));
    const room = Math.min(LOUDEST_ROOM, Math.max(QUIETEST_ROOM, quietest));
    return level > room + VOICE_ABOVE;
  };
};

export interface Phrases {
  /** The next piece of the recording, and whether a voice is in it. Answers with the phrase it ends. */
  readonly take: (piece: Float32Array, voiced: boolean) => Float32Array | null;
  /** The phrase there is so far, the recording being over. */
  readonly rest: () => Float32Array | null;
}

const lengthOf = (pieces: ReadonlyArray<Float32Array>) =>
  pieces.reduce((length, piece) => length + piece.length, 0);

/** Cuts a recording into what is said between two pauses. */
export const makePhrases = (): Phrases => {
  let pieces: Array<Float32Array> = [];
  let voice = 0;
  let silence = 0;
  const rest = () => {
    const said = voice >= samplesIn(LEAST) ? pieces : null;
    pieces = [];
    voice = 0;
    silence = 0;
    if (said === null) return null;
    const whole = new Float32Array(lengthOf(said));
    let at = 0;
    for (const piece of said) {
      whole.set(piece, at);
      at += piece.length;
    }
    return whole;
  };
  return {
    take: (piece, voiced) => {
      pieces.push(piece);
      if (voiced) {
        voice += piece.length;
        silence = 0;
      } else if (voice > 0) silence += piece.length;
      else while (lengthOf(pieces) > samplesIn(LEAD)) pieces.shift();
      const over =
        silence >= samplesIn(PAUSE) ||
        lengthOf(pieces) + piece.length > samplesIn(MAX_SCREEN_SPEECH_SECONDS);
      return voice > 0 && over ? rest() : null;
    },
    rest,
  };
};
