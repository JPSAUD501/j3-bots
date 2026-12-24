// SPDX-License-Identifier: AGPL-3.0-or-later
// What a person says before anything hears them, kept and then caught up with
// (decision 0195). Kept apart from the rest, so its worklet
// (`heldVoice.worklet.ts`) bundles nothing but this.

/** The name the worklet registers its processor by, which the page creates its node with. */
export const HELD_VOICE = "j3-held-voice";

/** What the page tells the worklet: to keep the sound, to give it, what it kept first, or to forget what it kept. */
export type HeldVoiceAsk = "hold" | "play" | "drop";
/** What the worklet tells the page: how far what it gives is behind what is said now, in seconds. */
export interface HeldVoiceTold {
  readonly behind: number;
}

/** How long the pieces are that a silence is told in, in seconds. */
const PIECE = 0.02;
/** How far back the room's own sound is read from, in seconds. */
const ROOM = 3;
/** How far above the room's sound a voice is, in decibels, and what the room is taken as no quieter and no louder than. */
const VOICE_ABOVE = 10;
const QUIETEST_ROOM = -57;
const LOUDEST_ROOM = -35;
/** How much of a silence is given while behind: the rest is left out, to catch up. */
const PAUSE = 0.2;
/** How much from before a voice is kept: its first sound is often too quiet to tell. */
const LEAD = 0.3;
/** The most that is kept, in seconds. */
const MOST = 30;
/** How many pieces there are at most on their way through while nothing is behind. */
const PASSING = 2;

const decibelsOf = (samples: Float32Array) => {
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  return sum === 0 ? -Infinity : 10 * Math.log10(sum / samples.length);
};

interface Piece {
  readonly samples: Float32Array;
  readonly silent: boolean;
}

/**
 * Keeps the sound while nothing hears it, and gives it from its first word
 * once something does, as fast as it was said but with its silences cut
 * short, until it is at what is said now.
 */
export class HeldVoice {
  private readonly size: number;
  private readonly rooms: Array<number> = [];
  private readonly kept: Array<Piece> = [];
  private filling: Float32Array;
  private filled = 0;
  private given = 0;
  /** How long the silence is that was given last, in pieces. */
  private quiet = 0;
  private holding = true;

  constructor(rate: number) {
    this.size = Math.round(rate * PIECE);
    this.filling = new Float32Array(this.size);
  }

  hold(): void {
    this.holding = true;
  }

  play(): void {
    this.holding = false;
  }

  drop(): void {
    this.kept.length = 0;
    this.given = 0;
    this.quiet = 0;
  }

  /** How far what it gives is behind what is said now, in seconds. */
  get behind(): number {
    return this.holding || this.kept.length <= PASSING ? 0 : this.kept.length * PIECE;
  }

  /** Takes what is said now, and fills `out` with what is to be heard. */
  pass(sound: Float32Array, out: Float32Array): void {
    this.take(sound);
    out.fill(0);
    if (this.holding) return;
    let at = 0;
    while (at < out.length) {
      const [first] = this.kept;
      if (first === undefined) return;
      const part = first.samples.subarray(this.given, this.given + out.length - at);
      out.set(part, at);
      at += part.length;
      this.given += part.length;
      if (this.given === first.samples.length) this.next(first);
    }
  }

  private take(sound: Float32Array): void {
    let from = 0;
    while (from < sound.length) {
      const part = sound.subarray(from, from + this.size - this.filled);
      this.filling.set(part, this.filled);
      this.filled += part.length;
      from += part.length;
      if (this.filled < this.size) return;
      this.keep(this.filling);
      this.filling = new Float32Array(this.size);
      this.filled = 0;
    }
  }

  private keep(samples: Float32Array): void {
    const level = decibelsOf(samples);
    this.rooms.push(level);
    if (this.rooms.length > ROOM / PIECE) this.rooms.shift();
    const room = Math.min(LOUDEST_ROOM, Math.max(QUIETEST_ROOM, Math.min(...this.rooms)));
    this.kept.push({ samples, silent: level < room + VOICE_ABOVE });
    if (!this.holding) return;
    // Until there is a voice only its lead is kept, and past the most, the latest.
    const most = this.kept.some(({ silent }) => !silent) ? MOST : LEAD;
    while (this.kept.length > most / PIECE) this.kept.shift();
  }

  /** Goes on to the piece after `last`, past a silence there was enough of. */
  private next(last: Piece): void {
    this.given = 0;
    this.kept.shift();
    this.quiet = last.silent ? this.quiet + 1 : 0;
    while (this.behind > 0 && this.quiet >= PAUSE / PIECE && this.kept[0]?.silent === true) {
      this.kept.shift();
    }
  }
}
