// SPDX-License-Identifier: AGPL-3.0-or-later

// The outline of a bot's bar on the screen, which is the bot itself: it hangs
// from the screen's top edge, which its corners curve out into, or lies free,
// round on every corner. Its lower edge is a string held at both ends, which
// the person's voice runs along.

/** How far the corners at the screen's edge reach out to each side, in px. */
const SHOULDER = 12;
const ROUND = 19;
/** How far the loudest voice swings the edge, and how far it hangs where motion is reduced, in px. */
const SWING = 7;
const HANGS = 4.5;
/** How far the bot's own thinking moves it. */
const RIPPLE = 0.8;

/** The level a quiet room reaches, and how much more a loud voice has. */
const ROOM = 0.2;
const VOICE = 0.5;
/** How much of the way to a louder level it goes in a 60th of a second: levels come ten times a second, and it would jump. */
const RISE = 0.3;
/** How much of its loudness it keeps for the next 60th. */
const KEEPS = 0.82;

/** How loud the person is, from 0 to 1, once `level` has been heard for `seconds` after it was `loud`. */
export const louder = (loud: number, level: number, seconds: number): number => {
  const heard = Math.min(1, Math.max(0, (level - ROOM) / VOICE));
  const keeps = (heard > loud ? 1 - RISE : KEEPS) ** (60 * seconds);
  const next = heard + (loud - heard) * keeps;
  return next < 0.004 ? 0 : next;
};

/** What moves the lower edge: the voice, the bot's thinking, and how long each has run, in seconds. */
export interface Edge {
  readonly loud: number;
  readonly thinks: number;
  readonly at: number;
  /** It has no waves, and only hangs lower with the voice: motion is reduced. */
  readonly still: boolean;
}

const px = (value: number) => value.toFixed(2);

/**
 * The outline of a bar of this size, from its top left corner. `hangs` goes
 * from 1, hanging from the screen's edge, to -1, free of it: the top corners
 * turn from one curve into the other through a square one.
 */
export const barOutline = (width: number, tall: number, hangs: number, edge: Edge): string => {
  const height = edge.still ? tall + HANGS * edge.loud : tall;
  if (height <= 0) return "";
  // Little of it out of the edge has corners as small as fit there.
  const fits = Math.min(1, height / (hangs > 0 ? SHOULDER * hangs + ROUND : 2 * ROUND));
  const out = SHOULDER * fits * Math.max(0, hangs);
  const round = Math.min(ROUND * fits, width / 2);
  const top = round * Math.max(0, -hangs);
  const from = round;
  const to = width - round;
  // On the eye alone the edge swells: more of a wave, or a deeper one, would drip from so short a string.
  const waves = 1 + (to - from) / 12;
  const swing = SWING * Math.min(1, 0.45 + (to - from) / 300);
  const lower = (along: number) => {
    const free = Math.sin(Math.PI * along);
    const voice = swing * edge.loud * (0.6 + 0.4 * Math.sin(along * waves - 14 * edge.at));
    const thinking = RIPPLE * edge.thinks * (1 + Math.sin(along * 7 - 6 * edge.at));
    return free * (voice + thinking);
  };
  let path = out > 0 ? `M${px(-out)} 0Q0 0 0 ${px(out)}` : `M${px(top)} 0Q0 0 0 ${px(top)}`;
  path += `V${px(height - round)}Q0 ${px(height)} ${px(from)} ${px(height)}`;
  if (!edge.still && (edge.loud > 0 || edge.thinks > 0.01)) {
    const steps = Math.max(36, Math.ceil((to - from) / 4));
    for (let step = 1; step < steps; step++) {
      const along = step / steps;
      path += `L${px(from + (to - from) * along)} ${px(height + lower(along))}`;
    }
  }
  path += `L${px(to)} ${px(height)}Q${px(width)} ${px(height)} ${px(width)} ${px(height - round)}`;
  return out > 0
    ? `${path}V${px(out)}Q${px(width)} 0 ${px(width + out)} 0Z`
    : `${path}V${px(top)}Q${px(width)} 0 ${px(width - top)} 0Z`;
};
