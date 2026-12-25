// SPDX-License-Identifier: AGPL-3.0-or-later
/** Who speaks in a conversation: the operator and a bot, them and several bots, or two bots. */
export type OpeningVoices = "bot" | "room" | "pair";

/** One bubble of the shape a conversation has while it is read. */
export interface OpeningBubble {
  /** The operator's, at the end side; a bot's otherwise. */
  readonly own: boolean;
  /** How many lines of text it is as tall as. */
  readonly lines: number;
  /** How much of the widest bubble it takes, in percent. */
  readonly width: number;
  /** It ends its author's run: where several bots speak, the face is beside it. */
  readonly last: boolean;
}

const bubbles: ReadonlyArray<OpeningBubble> = [
  { own: false, lines: 2, width: 78, last: true },
  { own: true, lines: 1, width: 44, last: true },
  { own: false, lines: 3, width: 92, last: false },
  { own: false, lines: 1, width: 52, last: true },
  { own: true, lines: 2, width: 66, last: true },
  { own: false, lines: 1, width: 70, last: true },
];

/** The bubbles a conversation shows while it is read, oldest first: only bots speak in a pair's. */
export const openingShape = (voices: OpeningVoices): ReadonlyArray<OpeningBubble> =>
  voices === "pair" ? bubbles.filter((bubble) => !bubble.own) : bubbles;
