// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * How a bot's avatar is drawn: a body (`avatarShapes`) with one lens eye and
 * an antenna whose tip is the status light. This file turns an `AvatarFace`,
 * the handful of numbers that say how open the eye is, where it looks and how
 * the body leans, into the geometry every renderer draws: the web's SVG, the
 * mobile app's SVG on the UI thread, and PNG stills. Which face a state shows
 * and how it moves over time is the client runtime's (`avatarSim`).
 *
 * Coordinates are in the avatar's 100-unit box, of which `avatarViewBox` is
 * the part a renderer frames; the antenna's light and its signals may reach
 * past it. The eye's parts are in the eye's own frame, centered on it, which
 * `AvatarFrame.eye` places on the body.
 *
 * Nothing is clipped: the eyelids are drawn over the lens in
 * the body's color, and a status light's cutout in the color of what the
 * avatar sits on, so a renderer only paints shapes in order, back to front:
 * the floor's shadow (large avatars only), stalk, body, lens, pupil, spiral,
 * glint, lids, closed-eye arc, happy eye, laughing eye, smile, blush, mouth, the light's
 * cutout, signal, light, and a laugh's sparkles (large avatars only).
 *
 * Its worklets take the values they use from where they are declared, as the
 * mobile app builds them, so each comes after everything of this file it uses
 * (apps/mobile/src/worklets.test.ts).
 */
import { avatarShapes } from "./avatarShapes.ts";
import {
  avatarCast,
  avatarShapeNames,
  type AvatarShapeName,
  botColors,
  type BotColor,
} from "./names.ts";
import type { ColorRole } from "./tokens.ts";

/**
 * The square a renderer frames: every body with its outline, which reaches
 * 96 at the feet, centered across; at rest the light stays inside its top.
 */
export const avatarViewBox = { x: 4.5, y: 5, size: 91 } as const;

/** The eye's radius. */
export const AVATAR_EYE = 14;

/** An avatar this size in px or smaller is small: its eye, stalk and light grow so they stay legible. */
export const AVATAR_SMALL = 28;

/** Where the status light takes its color from: the bot's own color or a color role. */
export type AvatarLight = "body" | Extract<ColorRole, "waiting" | "blocked" | "foreground">;

/** The signal around the light, one per state that has one. */
export type AvatarSignal = "ring" | "ping" | "arcs" | "dots";

/**
 * Everything that changes how an avatar looks, at one moment. Values the
 * client runtime eases between states are continuous; the rest come with
 * the state.
 */
export interface AvatarFace {
  /** How far the upper lid has come down, 0 open to 1 shut. */
  readonly lidTop: number;
  /** How far the lower lid has come up, 0 to 1. */
  readonly lidBottom: number;
  /** The upper lid's edge turned this many degrees, clockwise: a mood's slant (`moodLooks`). */
  readonly slant: number;
  /** A blink in progress, 0 to 1: it shuts both lids at once. */
  readonly blink: number;
  /** The pupil's radius. */
  readonly pupil: number;
  /** The glint larger by this share: a bright eye. */
  readonly glint: number;
  /** Where the eye looks, each -1 to 1 of how far the pupil can travel. */
  readonly gazeX: number;
  readonly gazeY: number;
  /** The eye closed into an arc, 0 open to 1: asleep or slumped. */
  readonly shut: number;
  /** The closed eye's bend: negative droops, as asleep; 0 is flat, as slumped. */
  readonly curve: number;
  /** The closed eye's tilt, in degrees. */
  readonly roll: number;
  /** The closed eye squeezed into a laugh, 0 to 1: from half on it shows as a thick dark ^ (`avatarCaret`) in place of its arc. */
  readonly laugh: number;
  /**
   * The shut eye glad, 0 to 1: from half on, a shut eye shows as a dark,
   * rounded ∩ (`avatarHappyEye`) in place of its arc. It never shows without
   * `smile` under it, so on a face with no other features it reads as a
   * happy eye and never as a frowning mouth.
   */
  readonly happy: number;
  /** A smile under the eye, 0 to 1: a ‿ in the pupil's color (`avatarSmile`), wider and deeper as it grows. */
  readonly smile: number;
  /** How far the eye sits above its place. */
  readonly eyeLift: number;
  /** How open the mouth is, 0 to 1. */
  readonly mouth: number;
  /** The antenna's lean from upright, in degrees, clockwise. */
  readonly antennaAngle: number;
  readonly antennaLength: number;
  /** How far the antenna's tip lags behind the body. */
  readonly lagX: number;
  readonly lagY: number;
  /** The light's size, 1 normal. */
  readonly lightScale: number;
  readonly light: AvatarLight;
  /** A halo about the light as it comes on, 0 none to 1. */
  readonly glow: number;
  /** The body's rise off the ground, 0 or negative: up is negative. */
  readonly hop: number;
  /** A small vertical bounce on top of `hop`. */
  readonly bob: number;
  /** The body's lean about its feet, in degrees. */
  readonly tilt: number;
  /** Breathing, a small share that stretches the body up. */
  readonly breath: number;
  /** A squash, as a share of the body's height; negative stretches it, as a fall does. */
  readonly squash: number;
  /** A swell: the whole body larger by this share, about its feet, as when it takes a little one back in. */
  readonly swell: number;
  /** A turn of the whole body about its middle, in degrees: a spin. */
  readonly spin: number;
  /** The whole body moved aside, in the avatar's units: positive is to the right. */
  readonly shift: number;
  /** How dizzy the eye is, 0 to 1: the pupil shrinks and circles, and a spiral turns in the lens. */
  readonly dizzy: number;
  /** How far round the dizzy eye has turned, in degrees. */
  readonly dizzyTurn: number;
  /** A blush on both sides under the eye, 0 to 1. */
  readonly blush: number;
  /** Seconds into a burst of sparkles off the top (`avatarSparkles`); null when none is flying. */
  readonly sparkles: number | null;
  readonly signal: AvatarSignal | null;
  /** The working ring's turn, in degrees. */
  readonly ring: number;
  /** The waiting ping's spread, 0 to 1, and how strongly it shows. */
  readonly ping: number;
  readonly pingOpacity: number;
  /** The speaking arcs' strength, inner and outer, 0 to 1. */
  readonly arcs: readonly [number, number];
  /** The thinking dots' size, near and far, 0 to 1. */
  readonly dots: readonly [number, number];
  /** Offline: drawn without color and half seen. */
  readonly asleep: boolean;
}

/** An affine transform as SVG's `matrix(a b c d e f)` takes it. */
export type AvatarMatrix = readonly [number, number, number, number, number, number];

export interface AvatarCircle {
  readonly x: number;
  readonly y: number;
  readonly r: number;
}

/** What a renderer draws for one face. */
export interface AvatarFrame {
  /** Places the body and everything on it, the antenna included, in the box. */
  readonly body: AvatarMatrix;
  /** Places the eye's parts on the body. */
  readonly eye: AvatarMatrix;
  /** Whether the lens, pupil, glint and lids show; a shut eye shows only its arc. */
  readonly open: boolean;
  readonly pupil: AvatarCircle;
  /** None on small avatars, where it would be a speck. */
  readonly glint: AvatarCircle | null;
  /** The dizzy eye's spiral (`avatarSpiral`), stroked in the pupil's color: how strongly it shows, and its turn. */
  readonly spiral: { readonly opacity: number; readonly turn: AvatarMatrix };
  /** How strongly the blush shows (`avatarBlush`), 0 none. */
  readonly blush: number;
  /** Filled in the body's color. Empty paths draw nothing. */
  readonly upperLid: string;
  readonly lowerLid: string;
  /** The shut eye, stroked in the lens color, `arcWidth` wide with round caps. */
  readonly arc: string;
  readonly arcOpacity: number;
  readonly arcWidth: number;
  /** The laughing eye (`avatarCaret`), stroked in the pupil's color, `caretWidth` wide with round caps and joins; it shows in place of the arc. */
  readonly caretOpacity: number;
  readonly caretWidth: number;
  /** The glad shut eye (`avatarHappyEye`), stroked like the laughing one, `happyWidth` wide; it shows in place of the arc. */
  readonly happyOpacity: number;
  readonly happyWidth: number;
  /** The smile (`avatarSmile`), in the eye's frame, stroked in the pupil's color, `smileWidth` wide with round caps. Empty when there is none. */
  readonly smile: string;
  readonly smileWidth: number;
  /** In the body's frame; filled in the pupil's color. No mouth when `ry` is 0. */
  readonly mouth: {
    readonly cx: number;
    readonly cy: number;
    readonly rx: number;
    readonly ry: number;
  };
  /** Stroked in the body's color, `stalkWidth` wide with round caps. */
  readonly stalk: string;
  readonly stalkWidth: number;
  readonly light: AvatarCircle;
  /** A ring about the light in the light's color, `haloOpacity` strong; nothing drawn at 0. */
  readonly halo: AvatarCircle;
  readonly haloOpacity: number;
  /**
   * The radius of a disc about the light in the color of what the avatar sits
   * on, under a light in a state's color: a band around it, so it stands
   * clear of the body and the stalk whatever their color. 0, nothing drawn,
   * for a light in the body's color, which is the antenna's own tip.
   */
  readonly lightCut: number;
  /** Places the signal at the light. */
  readonly signal: AvatarMatrix;
  /** Turns the working ring about the light. */
  readonly ring: AvatarMatrix;
  /**
   * The shadow on the floor under the body (`avatarShadow`), in the box, not
   * the body: narrower and fainter the higher the body is off the ground.
   * Null on an avatar smaller than `avatarShadow.from`.
   */
  readonly shadow: {
    readonly rx: number;
    readonly ry: number;
    readonly opacity: number;
  } | null;
  /**
   * Places each of a burst's sparkles (`avatarSparkles`) in the box, not the
   * body; a sparkle not yet out or already gone has no size. Null when no
   * burst is flying, and on an avatar smaller than `avatarSparkles.from`.
   */
  readonly sparkles: readonly [AvatarMatrix, AvatarMatrix, AvatarMatrix] | null;
}

/**
 * The dizzy eye's spiral, in the eye's frame: a little over two turns out
 * from the middle, stroked `width` wide in the pupil's color.
 */
export const avatarSpiral = {
  d: (() => {
    let d = "";
    for (let i = 0; i <= 44; i++) {
      const turn = 0.4 + i * 0.22;
      const r = turn * 0.86;
      const x = fixedNumber(Math.cos(turn) * r);
      const y = fixedNumber(Math.sin(turn) * r);
      d += `${i === 0 ? "M" : "L"}${x} ${y}`;
    }
    return d;
  })(),
  width: 2,
} as const;

/**
 * The laughing eye, in the eye's frame: a ^ squeezed shut, stroked in the
 * pupil's color, thick enough to read as a closed eye in a list, and with no
 * light in it, so it never reads as a squint or a tear.
 */
export const avatarCaret = {
  d: "M-10 5.5Q-5 -1.5 0 -5.5Q5 -1.5 10 5.5",
  width: 5.5,
  smallWidth: 7,
} as const;

/**
 * The glad shut eye, in the eye's frame: a rounded ∩, stroked in the pupil's
 * color, narrower and taller than the arc a sleeping eye shows, so it reads as
 * an eye squeezed in a smile. A wide, shallow arch in the middle of a face with
 * no mouth reads as a frowning mouth, so this one is dark, high and round, and
 * the smile under it always shows with it (decision 0189).
 */
export const avatarHappyEye = {
  d: "M-8.5 3.5Q-8 -7 0 -7Q8 -7 8.5 3.5",
  width: 4.2,
  smallWidth: 5.5,
} as const;

/**
 * The smile, a ‿ under the eye in the eye's frame, stroked in the pupil's
 * color: at `smile` 0 it is `half` units to each side and `depth` deep, and it
 * grows by `grow` of each at 1. It sits `y` below the eye's middle, where a
 * mouth would be. An open mouth takes its place.
 */
export const avatarSmile = {
  y: 19.5,
  half: 3.6,
  depth: 1.8,
  grow: 1,
  width: 2.8,
  smallWidth: 3.8,
} as const;

/**
 * The sparkles a laugh throws off the top of a large avatar, in the box: three
 * four-pointed stars filled with `avatar-sparkle`, each out `life` seconds,
 * starting `at` seconds into the burst, rising `rise` units from `above` the
 * antenna's root and drifting out `x` units to a side as they grow and shrink
 * again, a quarter turn as they go. Avatars smaller than `from` px throw none:
 * there they would be specks.
 */
export const avatarSparkles = {
  d: "M0 -5Q0.9 -0.9 5 0Q0.9 0.9 0 5Q-0.9 0.9 -5 0Q-0.9 -0.9 0 -5Z",
  stars: [
    { at: 0, x: -14, size: 0.9 },
    { at: 0.18, x: 13, size: 1.15 },
    { at: 0.34, x: -4, size: 0.9 },
  ],
  life: 0.32,
  above: 12,
  rise: 14,
  over: 0.66,
  from: 56,
} as const;

/**
 * How much higher a laughing small avatar rises off the ground: in a list a
 * laugh's hops would move it by a pixel or two, too little to read as a hop.
 */
const SMALL_LAUGH_RISE = 0.5;

/**
 * The blush, two soft ovals on the cheeks either side of the smile, in the
 * eye's frame, filled with `avatarEye.blush`. Right under the eye they read as
 * tears.
 */
export const avatarBlush = [
  { cx: -14, cy: 21, rx: 4.2, ry: 2.4 },
  { cx: 14, cy: 21, rx: 4.2, ry: 2.4 },
] as const;

/**
 * The shadow on the floor under a large avatar, in the box: an oval at the
 * body's feet, filled with `avatar-floor`. Avatars smaller than `from` px
 * draw none: in a list it would only be a smudge under every row.
 */
export const avatarShadow = { cx: 50, cy: 96.5, rx: 24, ry: 2.6, from: 56 } as const;

/**
 * The signals' geometry about the light, drawn in the body's color, 2.6 wide
 * with round caps; the waiting ping takes the waiting color.
 */
export const avatarSignals = {
  stroke: 2.6,
  /** A dashed ring that turns while the bot works. */
  ring: { r: 8.6, dash: [5.2, 3.8] },
  /** The waiting ping: a ring that spreads from `from` to `from + spread` and fades. */
  ping: { from: 6, spread: 9 },
  /** Two sound arcs, inner and outer, while the bot speaks. */
  arcs: ["M5.5 -6.6A8.6 8.6 0 0 1 8.5 1.5", "M8.6 -10.2A13.4 13.4 0 0 1 13.2 2.3"],
  /** Two thought dots rising off the light: filled. */
  dots: [
    { x: 7.5, y: -7, r: 2.8 },
    { x: 13, y: -13, r: 2.1 },
  ],
} as const;

/** The body's feet, which it leans and squashes about. */
const FEET = { x: 50, y: 94 } as const;
/** The body's middle, which it spins about. */
const MIDDLE = { x: 50, y: 62 } as const;

function fixed(n: number): number {
  "worklet";
  return Math.round(n * 100) / 100;
}

function fixedNumber(n: number): number {
  return Math.round(n * 100) / 100;
}

/** `n` on the nearest multiple of `step`, written short. */
function onStep(n: number, step: number): number {
  "worklet";
  return Math.round(Math.round(n / step) * step * 10_000) / 10_000;
}

/**
 * A circle's part on one side of the horizontal line `y = chord`: above it
 * when `above`, else below, the line turned `turn` radians about the
 * circle's middle. All of the circle past an edge, nothing short of it.
 */
function segment(r: number, chord: number, above: boolean, turn = 0): string {
  "worklet";
  const covered = above ? chord + r : r - chord;
  if (covered <= 0) return "";
  if (covered >= 2 * r) return `M${-r} 0A${r} ${r} 0 1 1 ${r} 0A${r} ${r} 0 1 1 ${-r} 0Z`;
  const w = Math.sqrt(r * r - chord * chord);
  const cos = Math.cos(turn);
  const sin = Math.sin(turn);
  // The chord's ends, turned: they stay on the circle, so the arc between them is the circle's.
  const end = (x: number) => `${fixed(x * cos - chord * sin)} ${fixed(x * sin + chord * cos)}`;
  const large = covered > r ? 1 : 0;
  return above
    ? `M${end(-w)}A${r} ${r} 0 ${large} 1 ${end(w)}Z`
    : `M${end(w)}A${r} ${r} 0 ${large} 1 ${end(-w)}Z`;
}

function clamp01(n: number): number {
  "worklet";
  return Math.min(1, Math.max(0, n));
}

/**
 * How a little one, a bot's small copy of itself, differs from the bot it came
 * out of: a larger eye set lower on the body, as a young face has, a larger
 * glint in it, and at the antenna's place a sprout with a round tip. Its body
 * is the bot's own silhouette, drawn lighter with a rim of the bot's color
 * (`littleOutline` wider than the body's own outline).
 */
export const littleFace = { eye: 1.16, eyeDrop: 3, glint: 0.34, light: 5.6, outline: 5 } as const;

/** Where each of a burst's sparkles is `seconds` into it, over an antenna rooted at `root`. */
function sparklesAt(
  seconds: number,
  root: { readonly x: number; readonly y: number },
  length: (n: number) => number,
): readonly [AvatarMatrix, AvatarMatrix, AvatarMatrix] {
  "worklet";
  const { stars, life, above, rise } = avatarSparkles;
  const place = (i: number): AvatarMatrix => {
    const star = stars[i] ?? stars[0];
    const s = (seconds - star.at) / life;
    if (s <= 0 || s >= 1) return [0, 0, 0, 0, root.x, root.y];
    const eased = s * s * (3 - 2 * s);
    const size = onStep(Math.sin(Math.PI * s) * star.size, 1 / 64);
    const turn = (s * Math.PI) / 2;
    return [
      size * Math.cos(turn),
      size * Math.sin(turn),
      -size * Math.sin(turn),
      size * Math.cos(turn),
      length(root.x + star.x * (0.6 + 0.6 * s)),
      length(root.y - above - rise * eased - i * 1.5),
    ];
  };
  return [place(0), place(1), place(2)];
}

/** The floor's shadow under a body `rise` units off the ground (negative is up). */
function shadowAt(rise: number): { rx: number; ry: number; opacity: number } {
  "worklet";
  const scale = onStep(Math.min(1, Math.max(0.35, 1 + rise / 40)), 1 / 64);
  return {
    rx: fixed(avatarShadow.rx * scale),
    ry: fixed(avatarShadow.ry * (0.5 + 0.5 * scale)),
    opacity: onStep(Math.min(1, Math.max(0.15, 1 + rise / 30)), 1 / 32),
  };
}

/**
 * `m` turned by `angle` radians about (`x`, `y`) in the box, then moved
 * `shift` aside.
 */
function turnAbout(
  m: AvatarMatrix,
  angle: number,
  x: number,
  y: number,
  shift: number,
): AvatarMatrix {
  "worklet";
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const [a, b, c, d, e, f] = m;
  return [
    cos * a - sin * b,
    sin * a + cos * b,
    cos * c - sin * d,
    sin * c + cos * d,
    cos * (e - x) - sin * (f - y) + x + shift,
    sin * (e - x) + cos * (f - y) + y,
  ];
}

/**
 * The geometry of `face` on `shape`, for an avatar `px` px wide; `little` for
 * one of a bot's little ones (`littleFace`). Pure, and a worklet, so the
 * mobile app runs it on the UI thread.
 *
 * Every length is rounded to a quarter of a pixel at `px`, and every turn or
 * scale to what moves a point at the body's edge that far: finer than anyone
 * sees, and coarse enough that a part at rest, or moving less than that,
 * keeps the same numbers frame after frame, so a renderer can leave it alone.
 */
export function avatarFrame(
  shapeName: AvatarShapeName,
  face: AvatarFace,
  px: number,
  little = false,
): AvatarFrame {
  "worklet";
  const shape = avatarShapes[shapeName];
  const small = px <= AVATAR_SMALL;
  const R = AVATAR_EYE;
  const grain = 25 / px;
  const length = (n: number) => onStep(n, grain);
  // A turn or scale of this much moves a point 50 units out, the body's reach from its feet, by the grain.
  const turnOf = (n: number) => onStep(n, grain / 50);

  // The body: a squash or a stretch about its feet, a lean, and its rise off the ground.
  // What it loses in height it gains in width, and the other way when it stretches.
  const swell = 1 + face.swell;
  const sy = (1 + face.breath - face.squash) * swell;
  const sx =
    (1 - face.breath * 0.6 + face.squash * 0.5 + Math.max(0, face.squash - 0.07) * 0.35) * swell;
  const t = (face.tilt * Math.PI) / 180;
  const a = turnOf(Math.cos(t) * sx);
  const b = turnOf(Math.sin(t) * sx);
  const c = turnOf(-Math.sin(t) * sy);
  const d = turnOf(Math.cos(t) * sy);
  const rise = (face.hop + face.bob) * (small ? 1 + SMALL_LAUGH_RISE * clamp01(face.laugh) : 1);
  const placed: AvatarMatrix = [
    a,
    b,
    c,
    d,
    length(FEET.x - (a * FEET.x + c * FEET.y)),
    length(rise + FEET.y - (b * FEET.x + d * FEET.y)),
  ];
  // A spin turns it about its middle, wherever it is; a shift moves it aside.
  const spin = turnOf((face.spin * Math.PI) / 180);
  const shift = length(face.shift);
  const body: AvatarMatrix =
    spin === 0 && shift === 0 ? placed : turnAbout(placed, spin, MIDDLE.x, MIDDLE.y + rise, shift);

  // The eye: lids from the blink, a shut eye, or the pose, whichever closes it most.
  const scale = shape.eyeScale * (small ? 1.24 : 1) * (little ? littleFace.eye : 1);
  const eyeY = length(shape.eye.y + face.eyeLift + (little ? littleFace.eyeDrop : 0));
  const eye: AvatarMatrix = [scale, 0, 0, scale, shape.eye.x, eyeY];
  const shutLids = Math.min(1, face.shut * 2);
  const top = length(-R + Math.max(face.lidTop, face.blink, shutLids) * R);
  const bottom = length(R - Math.max(face.lidBottom, face.blink * 0.85, shutLids) * R);
  // A dizzy pupil shrinks and circles the lens, whatever it was looking at.
  const dizzy = clamp01(face.dizzy);
  const pupil = length(face.pupil * (1 - 0.55 * dizzy));
  const reach = R - pupil - 1.2;
  const orbit = (face.dizzyTurn * Math.PI) / 180;
  const px0 = length((face.gazeX * (1 - dizzy) + Math.cos(orbit) * 0.45 * dizzy) * reach);
  const py0 = length((face.gazeY * (1 - dizzy) + Math.sin(orbit) * 0.45 * dizzy) * reach);
  const spiralTurn = turnOf(orbit);
  const lid = R + 0.6;
  const k = length(face.curve);
  const roll = turnOf((face.roll * Math.PI) / 180);
  const turn = (x: number, y: number) =>
    `${fixed(x * Math.cos(roll) - y * Math.sin(roll))} ${fixed(x * Math.sin(roll) + y * Math.cos(roll))}`;

  // The antenna, its tip trailing the body by the lag.
  const angle = (face.antennaAngle * Math.PI) / 180;
  const root = shape.antenna;
  const tipX = length(root.x + Math.sin(angle) * face.antennaLength + face.lagX);
  const tipY = length(root.y - Math.cos(angle) * face.antennaLength + face.lagY);
  const signalScale = small ? 1.25 : 1;
  const lightR = length((little ? littleFace.light : small ? 6.4 : 4.8) * face.lightScale);
  const ring = turnOf((face.ring * Math.PI) / 180);
  const shutOpacity = onStep(clamp01((face.shut - 0.5) * 2), 1 / 32);
  const laughing = face.laugh >= 0.5;
  const glad = !laughing && face.happy >= 0.5;
  // An open mouth takes the smile's place.
  const smiling = onStep(clamp01(face.smile) * (1 - clamp01(face.mouth * 6)), 1 / 32);
  const smileHalf = length(avatarSmile.half * (1 + avatarSmile.grow * smiling));
  const smileDepth = length(avatarSmile.depth * (1 + avatarSmile.grow * smiling) * 2);

  return {
    body,
    eye,
    open: face.shut < 0.5,
    pupil: { x: px0, y: py0, r: pupil },
    // A little one keeps its glint at any size: it is most of what makes its eye a young one.
    glint:
      small && !little
        ? null
        : {
            x: length(px0 + pupil * 0.36),
            y: length(py0 - pupil * 0.38),
            r: length(pupil * (little ? littleFace.glint : 0.27 * (1 + face.glint))),
          },
    spiral: {
      opacity: onStep(dizzy, 1 / 32),
      turn: [
        Math.cos(spiralTurn),
        Math.sin(spiralTurn),
        -Math.sin(spiralTurn),
        Math.cos(spiralTurn),
        0,
        0,
      ],
    },
    blush: onStep(clamp01(face.blush), 1 / 32),
    upperLid: segment(lid, top, true, turnOf((face.slant * Math.PI) / 180)),
    lowerLid: segment(lid, bottom, false),
    arc: `M${turn(-10.5, k * 0.45)}Q${turn(0, -k)} ${turn(10.5, k * 0.45)}`,
    arcOpacity: laughing || glad ? 0 : shutOpacity,
    arcWidth: small ? 5 : 3.8,
    caretOpacity: laughing ? shutOpacity : 0,
    caretWidth: small ? avatarCaret.smallWidth : avatarCaret.width,
    happyOpacity: glad ? shutOpacity : 0,
    happyWidth: small ? avatarHappyEye.smallWidth : avatarHappyEye.width,
    smile:
      smiling === 0
        ? ""
        : `M${-smileHalf} ${avatarSmile.y}Q0 ${fixed(avatarSmile.y + smileDepth)} ${smileHalf} ${avatarSmile.y}`,
    smileWidth: small ? avatarSmile.smallWidth : avatarSmile.width,
    mouth: {
      cx: shape.eye.x,
      cy: length(eyeY + R * scale + 6.5),
      rx: 5.2,
      ry: length(face.mouth * 4.6),
    },
    stalk: `M${root.x} ${root.y + 4}Q${root.x} ${length(root.y - face.antennaLength * 0.62)} ${tipX} ${tipY}`,
    stalkWidth: small ? 5.5 : 4,
    light: { x: tipX, y: tipY, r: lightR },
    halo: { x: tipX, y: tipY, r: length(lightR * (1.5 + 1.7 * face.glow)) },
    haloOpacity: onStep(clamp01(face.glow) * 0.55, 1 / 32),
    lightCut: face.light === "body" ? 0 : length(lightR + (small ? 4 : 2.6)),
    signal: [signalScale, 0, 0, signalScale, tipX, tipY],
    ring: [Math.cos(ring), Math.sin(ring), -Math.sin(ring), Math.cos(ring), 0, 0],
    shadow: px < avatarShadow.from ? null : shadowAt(rise),
    sparkles:
      face.sparkles === null || px < avatarSparkles.from
        ? null
        : sparklesAt(face.sparkles, root, length),
  };
}

/** One of an avatar's corner marks: a disc `disc` px across, its center `inset` px in from the corner both ways, cut out of the body by a band `band` px wide. */
export interface AvatarMark {
  readonly disc: number;
  readonly band: number;
  readonly inset: number;
}

/**
 * The two marks an avatar `size` px across can carry, each at a lower corner
 * of its own so both read at once: the primary bot's star at the end corner
 * (never under 14 px, so the star reads), the status dot at the start corner
 * (never under 10 px). Each sits 16% of the avatar in from its corner, over
 * the body's edge, in a band of what the avatar is on: 2 px, 3 px from a
 * 56 px avatar up.
 */
export function avatarMarks(size: number): {
  readonly primary: AvatarMark;
  readonly status: AvatarMark;
} {
  const band = size >= 56 ? 3 : 2;
  const inset = fixed(size * 0.16);
  return {
    primary: { disc: Math.max(14, Math.round(size * 0.34)), band, inset },
    status: { disc: Math.max(10, Math.round(size * 0.2)), band, inset },
  };
}

/**
 * Where the roster's dots stand by an avatar `size` px wide while its bot is
 * split: one for each little one at work, `most` at most, along the avatar's
 * lower edge on the side away from the primary bot's star. Each is the top
 * left of a dot `size` wide, `x` from the avatar's edge on that side.
 */
export function littleDots(
  size: number,
  most: number,
): {
  readonly size: number;
  readonly places: ReadonlyArray<{ readonly x: number; readonly y: number }>;
} {
  const dot = Math.max(8, Math.round(size * 0.225));
  const places = Array.from({ length: most }, (_, index) => {
    const angle = ((118 + index * 21) * Math.PI) / 180;
    return {
      x: fixed(size / 2 + Math.cos(angle) * size * 0.55 - dot / 2),
      y: fixed(size * 0.55 + Math.sin(angle) * size * 0.55 - dot / 2),
    };
  });
  return { size: dot, places };
}

/** A matrix as SVG writes it. */
export const matrixAttribute = (m: AvatarMatrix): string =>
  `matrix(${m.map((n) => Math.round(n * 10_000) / 10_000).join(" ")})`;

/**
 * The three bots that stand for the team on screens where it is still to
 * come: the first three of the cast, the middle one larger, sizes in px.
 */
export const avatarEnsemble = avatarCast
  .slice(0, 3)
  .map((avatar, index) => ({ avatar, size: index === 1 ? 56 : 40 }));

const isShape = (token: string): token is AvatarShapeName =>
  (avatarShapeNames as ReadonlyArray<string>).includes(token);
const isColor = (token: string): token is BotColor =>
  (botColors as ReadonlyArray<string>).includes(token);

/**
 * An avatar's tokens as this version can draw them. A token it does not
 * know, from a newer server, falls back instead of failing: a dome in slate.
 */
export function resolveAvatar(avatar: { readonly shape: string; readonly color: string }): {
  readonly shape: AvatarShapeName;
  readonly color: BotColor;
} {
  return {
    shape: isShape(avatar.shape) ? avatar.shape : "dome",
    color: isColor(avatar.color) ? avatar.color : "slate",
  };
}
