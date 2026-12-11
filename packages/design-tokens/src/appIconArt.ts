// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The art of the app's icons, the tray's and the favicon's: the pair, two
 * bots arriving from the plate's bottom edge and looking at each other, a
 * mint bean behind and on the left, an iris dome in front and on the right.
 * They are drawn with the avatars' own geometry (`avatar.ts`), so the icon
 * and the bots are one design. Every platform's icon is drawn from it
 * (`raster/appIcon.ts`), so the icon changes here and nowhere else. J3
 * Browser's icon is a window with the same pair at the bottom of its page
 * (`browserIconArt.ts`).
 */
import type { AvatarShapeName, BotColor } from "./names.ts";

/** One of the pair: a bot's body as the avatars draw it. */
export interface PairBot {
  readonly shape: AvatarShapeName;
  readonly color: BotColor;
}

/**
 * Where one of the pair stands in a drawing and what of its face it keeps,
 * in the plate's units, whose square is 100 on a side. The rest of its face
 * is the avatar's own at rest.
 */
export interface BotDrawing {
  /** Where the middle of its eye is on the plate. */
  readonly x: number;
  readonly y: number;
  /** The side of its avatar's 100-unit box, in the plate's units. */
  readonly size: number;
  /** Its eye's size, as a share of the one its body draws. */
  readonly eye: number;
  /** Its pupil's radius, in the eye's units, whose lens is 14 in radius. */
  readonly pupil: number;
  /**
   * Where its pupil goes, as `AvatarFace`'s gaze, in place of the art's own
   * gaze: a small drawing sets it so the pupil lands on whole px, and may
   * take it to the lens's edge, past where an avatar's would stop.
   */
  readonly look?: { readonly x: number; readonly y: number };
  /** The glint in the pupil, or none: at a few px it would only grey it. */
  readonly glint: boolean;
  /** The smile under the eye (`AvatarFace.smile`), 0 for none. */
  readonly smile: number;
  /** How wide the smile is stroked, in the eye's units. */
  readonly smileWidth: number;
  /** How long its antenna is, and how wide its stalk, in the avatar's units. */
  readonly antenna: number;
  /** How far its antenna leans from upright, in degrees, clockwise: toward the other bot. */
  readonly lean: number;
  readonly stalk: number;
  /** Its light's radius, in the avatar's units. */
  readonly light: number;
}

/** One drawing of the pair, for the icons from a size up to the next drawing's. */
export interface PairDrawing {
  /** The smallest icon it is for, by its side in px. */
  readonly from: number;
  /** The plate shaded from top to bottom, or in one color. */
  readonly plate: "shaded" | "flat";
  /** A glow around each light, on a dark ground. */
  readonly glow: boolean;
  /** How wide a clear band parts the bot in front from the one behind, in the plate's units. */
  readonly gap: number;
  /** The bot behind and the bot in front. */
  readonly back: BotDrawing;
  readonly front: BotDrawing;
  /** J3 Browser's window, which the pair peeks over the bottom of; J3 Bots' drawings have none. */
  readonly window?: WindowDrawing;
}

/**
 * A browser's window on the plate, in the plate's units: a white page with
 * rounded corners, a tinted bar across its top with an address in it and a
 * dot in the bot's color, and the pair clipped by its edges.
 */
export interface WindowDrawing {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly radius: number;
  /** How tall the bar across its top is. */
  readonly bar: number;
  /** The address: a white pill in the bar, or none where it would be a smudge. */
  readonly address: {
    readonly x: number;
    readonly width: number;
    readonly height: number;
  } | null;
  /** The dot at the bar's start, in the color of the bot in front. */
  readonly dot: { readonly x: number; readonly r: number };
}

/**
 * Where each of the pair looks: at the other, or up at what is above them.
 * The tray turns both to the operator while something waits on them.
 */
export type PairGaze = "each-other" | "up";

export interface IconArt {
  /** The bot behind, on the left, and the bot in front, on the right. */
  readonly pair: { readonly back: PairBot; readonly front: PairBot };
  readonly gaze: PairGaze;
  /**
   * How much of the way to white a light is lit, on a dark ground: there a
   * bot's own color would be a dim light. On a light ground it is the bot's
   * own color, which a paler one would only fade.
   */
  readonly lit: number;
  /** The glow around a light: its color at `opacity` at the light's middle, gone `reach` lights out. */
  readonly glow: { readonly reach: number; readonly opacity: number };
  /**
   * The plate, each color as `#rrggbb`, the same in every theme, as an icon
   * is: shaded from `top` to `bottom`, or `flat`.
   */
  readonly plate: { readonly top: string; readonly bottom: string; readonly flat: string };
  /** The window's colors, as `#rrggbb`: its page, and the bar across its top. */
  readonly window: { readonly page: string; readonly bar: string };
  /** The drawings, from the smallest to the largest. The first serves every smaller icon too. */
  readonly drawings: readonly [PairDrawing, ...ReadonlyArray<PairDrawing>];
}

/**
 * J3 Bots' icon: the pair arriving. Both rise from the plate's bottom edge,
 * which cuts their bodies, their lights on and a small glad smile under each
 * eye. The plate is the chrome's near-black, so the bots' colors are all the
 * icon's color.
 *
 * Each drawing is made for its pixels. From 64 px up the faces are the
 * avatars' own, with a glint, a smile and a glow around each light. At 48 px
 * there is no glow. At 32 and 24 px the eyes grow, the glint goes, the smile
 * is drawn heavier and the antennas shorter and thicker. At 16 px the pair
 * fills the plate, each eye a lens of 4 or 5 px with a dark pupil turned to
 * the other bot, and each antenna is only its light, a dot over the head: a
 * smile and a stalk would be a px of mud.
 */
export const iconArt: IconArt = {
  pair: { back: { shape: "bean", color: "mint" }, front: { shape: "dome", color: "iris" } },
  gaze: "each-other",
  lit: 0.45,
  glow: { reach: 3.4, opacity: 0.55 },
  plate: { top: "#232329", bottom: "#0a0a0c", flat: "#131316" },
  window: { page: "#ffffff", bar: "#e4e3ec" },
  drawings: [
    {
      from: 16,
      plate: "flat",
      glow: false,
      gap: 6.25,
      back: {
        x: 31.25,
        y: 50,
        size: 80,
        eye: 1.21,
        pupil: 8.4,
        look: { x: 1.6, y: 0 },
        glint: false,
        smile: 0,
        smileWidth: 0,
        antenna: 20.9,
        lean: 0,
        stalk: 0,
        light: 9.4,
      },
      front: {
        x: 71.875,
        y: 71.875,
        size: 88,
        eye: 1.27,
        pupil: 6.7,
        look: { x: -0.46, y: -0.46 },
        glint: false,
        smile: 0,
        smileWidth: 0,
        antenna: 16.55,
        lean: -12.5,
        stalk: 0,
        light: 8.5,
      },
    },
    {
      from: 24,
      plate: "flat",
      glow: false,
      gap: 4.2,
      back: {
        x: 25,
        y: 51,
        size: 84,
        eye: 1.24,
        pupil: 7,
        glint: false,
        smile: 0,
        smileWidth: 0,
        antenna: 11,
        lean: 10,
        stalk: 6,
        light: 7,
      },
      front: {
        x: 68,
        y: 69,
        size: 94,
        eye: 1.24,
        pupil: 7,
        glint: false,
        smile: 0,
        smileWidth: 0,
        antenna: 11,
        lean: -10,
        stalk: 6,
        light: 6.4,
      },
    },
    {
      from: 32,
      plate: "flat",
      glow: false,
      gap: 3.4,
      back: {
        x: 26,
        y: 52,
        size: 82,
        eye: 1.18,
        pupil: 6.8,
        glint: false,
        smile: 0.4,
        smileWidth: 4.4,
        antenna: 13,
        lean: 10,
        stalk: 5.5,
        light: 6.4,
      },
      front: {
        x: 67,
        y: 69,
        size: 90,
        eye: 1.18,
        pupil: 6.8,
        glint: false,
        smile: 0.4,
        smileWidth: 4.4,
        antenna: 13,
        lean: -10,
        stalk: 5.5,
        light: 6,
      },
    },
    {
      from: 48,
      plate: "shaded",
      glow: false,
      gap: 2.8,
      back: {
        x: 27,
        y: 52,
        size: 80,
        eye: 1.08,
        pupil: 6.6,
        glint: true,
        smile: 0.4,
        smileWidth: 3.6,
        antenna: 15,
        lean: 10,
        stalk: 4.8,
        light: 5.6,
      },
      front: {
        x: 67,
        y: 70,
        size: 88,
        eye: 1.08,
        pupil: 6.6,
        glint: true,
        smile: 0.4,
        smileWidth: 3.6,
        antenna: 15,
        lean: -10,
        stalk: 4.8,
        light: 5.4,
      },
    },
    {
      from: 64,
      plate: "shaded",
      glow: true,
      gap: 2.4,
      back: {
        x: 27,
        y: 52,
        size: 78,
        eye: 1,
        pupil: 6.4,
        glint: true,
        smile: 0.4,
        smileWidth: 2.8,
        antenna: 17,
        lean: 10,
        stalk: 4,
        light: 5.2,
      },
      front: {
        x: 67,
        y: 70,
        size: 88,
        eye: 1,
        pupil: 6.4,
        glint: true,
        smile: 0.4,
        smileWidth: 2.8,
        antenna: 17,
        lean: -10,
        stalk: 4,
        light: 5,
      },
    },
  ],
};
