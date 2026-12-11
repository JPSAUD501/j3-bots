// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Avatars as pixels: one face of `avatar.ts` drawn onto a `Canvas`, for
 * images that cannot be SVG, such as notification images. The face is the
 * caller's: a still form of the model (`stillFace`).
 */
import {
  AVATAR_EYE,
  avatarFrame,
  avatarHappyEye,
  avatarSignals,
  avatarViewBox,
  resolveAvatar,
  type AvatarFace,
  type AvatarMatrix,
} from "../avatar.ts";
import { avatarShapes } from "../avatarShapes.ts";
import { avatarEye, botPalette } from "../botPalette.ts";
import { parseColor, toSrgb8, type LinearRgb, washedOut } from "../color.ts";
import { roomPicture, type RoomSlot } from "../roomPicture.ts";
import { colors, type Themed } from "../tokens.ts";
import {
  Canvas,
  flattenPath,
  isPixelCount,
  mapSubpaths,
  type Point,
  type Rgb,
  type Subpath,
} from "./canvas.ts";

/** An avatar's tokens: its shape and its color. */
interface AvatarTokens {
  readonly shape: string;
  readonly color: string;
}

/** Where an avatar lands on a canvas: its box's top left corner and its side, in px. */
export interface AvatarBox {
  readonly x: number;
  readonly y: number;
  readonly size: number;
}

const srgb = (color: LinearRgb): Rgb => toSrgb8(color);

const apply = (m: AvatarMatrix, p: Point): Point => ({
  x: m[0] * p.x + m[2] * p.y + m[4],
  y: m[1] * p.x + m[3] * p.y + m[5],
});

const ellipse = (cx: number, cy: number, rx: number, ry: number) =>
  `M${cx - rx} ${cy}A${rx} ${ry} 0 1 1 ${cx + rx} ${cy}A${rx} ${ry} 0 1 1 ${cx - rx} ${cy}Z`;

const circle = (x: number, y: number, r: number) => ellipse(x, y, r, r);

/**
 * Draws `face` into `box` on `canvas`, in `theme`'s colors. A still image has
 * nothing to fade into, so an offline bot keeps its parts opaque and only
 * loses its color. `shownAt` is the size it shows at, in px, when that is not
 * the box's: drawn on a screen of more pixels than px, it takes the
 * proportions of its size on screen, as an avatar of 28 px and under draws
 * its eye larger.
 */
export function drawAvatar(
  canvas: Canvas,
  avatar: AvatarTokens,
  face: AvatarFace,
  theme: keyof Themed,
  box: AvatarBox,
  shownAt: number = box.size,
) {
  const { shape: shapeName, color } = resolveAvatar(avatar);
  const shape = avatarShapes[shapeName];
  const frame = avatarFrame(shapeName, face, shownAt);
  const unit = box.size / avatarViewBox.size;
  const toBox = (p: Point): Point => ({
    x: box.x + (p.x - avatarViewBox.x) * unit,
    y: box.y + (p.y - avatarViewBox.y) * unit,
  });
  const onBody = (d: string): ReadonlyArray<Subpath> =>
    mapSubpaths(flattenPath(d), (p) => toBox(apply(frame.body, p)));
  const onEye = (d: string): ReadonlyArray<Subpath> =>
    mapSubpaths(flattenPath(d), (p) => toBox(apply(frame.body, apply(frame.eye, p))));
  const onSignal = (d: string, turn?: AvatarMatrix): ReadonlyArray<Subpath> =>
    mapSubpaths(flattenPath(d), (p) =>
      toBox(apply(frame.body, apply(frame.signal, turn === undefined ? p : apply(turn, p)))),
    );
  const tone = (value: string): Rgb => {
    const parsed = parseColor(value);
    return srgb(face.asleep ? washedOut(parsed) : parsed);
  };
  const bodyColor = tone(botPalette[color][theme]);
  const lens = tone(avatarEye.lens);
  const pupil = tone(avatarEye.pupil);
  // The eye scales with the body's frame: strokes on it are as wide as the box draws them.
  const eyeUnit = unit * frame.eye[0];

  canvas.stroke(onBody(frame.stalk), frame.stalkWidth * unit, bodyColor);
  const body = onBody(shape.path);
  canvas.fill(body, bodyColor);
  canvas.stroke(body, shape.outline * unit, bodyColor);

  if (frame.open) {
    canvas.fill(onEye(circle(0, 0, AVATAR_EYE)), lens);
    canvas.fill(onEye(circle(frame.pupil.x, frame.pupil.y, frame.pupil.r)), pupil);
    if (frame.glint !== null) {
      canvas.fill(onEye(circle(frame.glint.x, frame.glint.y, frame.glint.r)), lens);
    }
    for (const cover of [frame.upperLid, frame.lowerLid]) {
      if (cover !== "") canvas.fill(onEye(cover), bodyColor);
    }
  }
  if (frame.arcOpacity > 0) {
    canvas.stroke(onEye(frame.arc), frame.arcWidth * eyeUnit, lens, { opacity: frame.arcOpacity });
  }
  if (frame.happyOpacity > 0) {
    canvas.stroke(onEye(avatarHappyEye.d), frame.happyWidth * eyeUnit, pupil, {
      opacity: frame.happyOpacity,
    });
  }
  if (frame.smile !== "") canvas.stroke(onEye(frame.smile), frame.smileWidth * eyeUnit, pupil);
  if (frame.mouth.ry > 0) {
    const { cx, cy, rx, ry } = frame.mouth;
    // The mouth is drawn in the pupil's color, on the body.
    canvas.fill(onBody(ellipse(cx, cy, rx, ry)), pupil);
  }

  const { x, y, r } = frame.light;
  // A status light stands in a clear cutout of the body.
  if (frame.lightCut > 0) canvas.clear(onBody(circle(x, y, frame.lightCut)));

  const signalWidth = avatarSignals.stroke * unit * frame.signal[0];
  switch (face.signal) {
    case "ring":
      canvas.stroke(
        onSignal(circle(0, 0, avatarSignals.ring.r), frame.ring),
        signalWidth,
        bodyColor,
        {
          dash: [avatarSignals.ring.dash[0] * unit, avatarSignals.ring.dash[1] * unit],
        },
      );
      break;
    case "ping":
      canvas.stroke(
        onSignal(circle(0, 0, avatarSignals.ping.from + face.ping * avatarSignals.ping.spread)),
        signalWidth,
        tone(colors.waiting[theme]),
        { opacity: face.pingOpacity },
      );
      break;
    case "arcs":
      avatarSignals.arcs.forEach((d, i) => {
        canvas.stroke(onSignal(d), signalWidth, bodyColor, { opacity: face.arcs[i] ?? 1 });
      });
      break;
    case "dots":
      avatarSignals.dots.forEach((dot, i) => {
        canvas.fill(onSignal(circle(dot.x, dot.y, dot.r * (face.dots[i] ?? 1))), bodyColor);
      });
      break;
    case null:
      break;
  }

  const light = face.light === "body" ? bodyColor : tone(colors[face.light][theme]);
  canvas.fill(onBody(circle(x, y, r)), light);
}

/**
 * A clear canvas `size` px square, for a still image. `size` is a whole
 * number of px, at least 1; anything else throws a `RangeError`.
 */
function stillCanvas(size: number): Canvas {
  if (!isPixelCount(size)) {
    throw new RangeError(`A still avatar's size is a whole number of px, at least 1, not ${size}.`);
  }
  return new Canvas(size, size);
}

/**
 * A still avatar as a PNG `size` px square on a clear background, in
 * `theme`'s colors: for a notification's image, or text a native field
 * draws, where SVG is not accepted. `size` is a whole number of px, at least
 * 1; anything else throws a `RangeError`. `shownAt`, when it differs, is the
 * size the image shows at on a screen of `size / shownAt` pixels per px,
 * whose proportions it takes.
 */
export function renderStillAvatar(
  avatar: AvatarTokens,
  face: AvatarFace,
  theme: keyof Themed,
  size: number,
  shownAt: number = size,
): Uint8Array<ArrayBuffer> {
  const canvas = stillCanvas(size);
  drawAvatar(canvas, avatar, face, theme, { x: 0, y: 0, size }, shownAt);
  return canvas.png();
}

/** How wide a clear band cuts a room's front member out of the one behind, in the 100-unit box. */
const ROOM_CUTOUT = 8;

/**
 * The strokes of "+" and the digits, on a grid 6 wide and 10 tall, for the
 * "+N" of a room of more than four: the raster has no type to set it in.
 */
const GLYPHS: Readonly<Record<string, string>> = {
  "+": "M3 2.6L3 7.4M0.6 5L5.4 5",
  "0": "M3 0Q6 0 6 5Q6 10 3 10Q0 10 0 5Q0 0 3 0",
  "1": "M1 2L3.6 0L3.6 10",
  "2": "M0.5 2.6Q0.5 0 3 0Q5.5 0 5.5 2.6Q5.5 4.4 3.6 6L0.5 10L5.6 10",
  "3": "M0.6 1.2Q1.6 0 3 0Q5.5 0 5.5 2.5Q5.5 4.7 2.6 4.8Q5.8 4.9 5.8 7.4Q5.8 10 3 10Q1.3 10 0.4 8.7",
  "4": "M4.3 10L4.3 0L0 7L6 7",
  "5": "M5.4 0L1 0L0.6 4.6Q1.6 3.7 3 3.7Q5.8 3.7 5.8 6.8Q5.8 10 3 10Q1.3 10 0.4 8.8",
  "6": "M5 0.6Q4.2 0 3 0Q0 0 0 5.6Q0 10 3 10Q5.8 10 5.8 7Q5.8 4.2 3 4.2Q1 4.2 0.1 6",
  "7": "M0.3 0L5.8 0L2.2 10",
  "8": "M3 4.6Q5.4 4.6 5.4 2.3Q5.4 0 3 0Q0.6 0 0.6 2.3Q0.6 4.6 3 4.6Q6 4.6 6 7.3Q6 10 3 10Q0 10 0 7.3Q0 4.6 3 4.6",
  "9": "M5.9 4Q5 5.8 3 5.8Q0.2 5.8 0.2 3Q0.2 0 3 0Q6 0 6 4.4Q6 10 3 10Q1.8 10 1 9.4",
};
/** A glyph's width and the space after it, on the glyphs' grid. */
const GLYPH_ADVANCE = 7.4;
/** How tall the "+N" stands, as a share of its chip's side. */
const MORE_HEIGHT = 0.36;

/** `slot` of a picture in `box`, in px. */
const placed = (box: AvatarBox, slot: RoomSlot): AvatarBox => ({
  x: box.x + slot.x * box.size,
  y: box.y + slot.y * box.size,
  size: slot.size * box.size,
});

/** The "+N" chip of a room of more than four: a round of `muted`, its count in `muted-foreground`. */
function drawMore(canvas: Canvas, count: number, theme: keyof Themed, at: AvatarBox) {
  const r = at.size / 2;
  canvas.fill(flattenPath(circle(at.x + r, at.y + r, r)), srgb(parseColor(colors.muted[theme])));
  const text = `+${count}`;
  const unit = (at.size * MORE_HEIGHT) / 10;
  const width = (text.length * GLYPH_ADVANCE - (GLYPH_ADVANCE - 6)) * unit;
  const left = at.x + r - width / 2;
  const top = at.y + r - 5 * unit;
  const ink = srgb(parseColor(colors["muted-foreground"][theme]));
  [...text].forEach((glyph, index) => {
    const d = GLYPHS[glyph];
    if (d === undefined) return;
    const strokes = mapSubpaths(flattenPath(d), (p) => ({
      x: left + (index * GLYPH_ADVANCE + p.x) * unit,
      y: top + p.y * unit,
    }));
    canvas.stroke(strokes, 1.5 * unit, ink);
  });
}

/**
 * Draws a room's picture into `box` on `canvas` (`roomPicture`): its members
 * in their places, each in `face`, and past four the "+N" of the rest. A face
 * drawn over another is cut out of it by a clear band.
 */
function drawRoomAvatar(
  canvas: Canvas,
  members: ReadonlyArray<AvatarTokens>,
  face: AvatarFace,
  theme: keyof Themed,
  box: AvatarBox,
) {
  const picture = roomPicture(members.length);
  picture.faces.forEach((slot, index) => {
    const member = members[index];
    if (member === undefined) return;
    const at = placed(box, slot);
    if (slot.cutout) {
      const shape = avatarShapes[resolveAvatar(member).shape];
      const unit = at.size / avatarViewBox.size;
      const outline = mapSubpaths(flattenPath(shape.path), (p) => ({
        x: at.x + (p.x - avatarViewBox.x) * unit,
        y: at.y + (p.y - avatarViewBox.y) * unit,
      }));
      canvas.clear(outline, (shape.outline + ROOM_CUTOUT) * unit);
    }
    drawAvatar(canvas, member, face, theme, at);
  });
  if (picture.more !== null)
    drawMore(canvas, picture.more.count, theme, placed(box, picture.more.slot));
}

/**
 * A still room avatar as a PNG `size` px square on a clear background, in
 * `theme`'s colors: its members in the room's picture (`roomPicture`), each
 * in `face`, as a room shows anywhere. `size` is a whole number of
 * px, at least 1; anything else throws a `RangeError`.
 */
export function renderStillRoomAvatar(
  members: ReadonlyArray<AvatarTokens>,
  face: AvatarFace,
  theme: keyof Themed,
  size: number,
): Uint8Array<ArrayBuffer> {
  const canvas = stillCanvas(size);
  drawRoomAvatar(canvas, members, face, theme, { x: 0, y: 0, size });
  return canvas.png();
}

/**
 * How much of an adaptive icon's side its face takes: the middle of its
 * 108 dp, which no launcher's or notification's mask cuts.
 */
export const ADAPTIVE_ICON_FACE = 0.58;

/** An opaque canvas `size` px square in `plate`, for an adaptive icon. */
function iconCanvas(size: number, plate: string): Canvas {
  if (!isPixelCount(size)) {
    throw new RangeError(`An icon's size is a whole number of px, at least 1, not ${size}.`);
  }
  return new Canvas(size, size, toSrgb8(parseColor(plate)));
}

/** The box an adaptive icon's face takes on a canvas `size` px square. */
function iconBox(size: number): AvatarBox {
  const side = Math.round(size * ADAPTIVE_ICON_FACE);
  const at = Math.round((size - side) / 2);
  return { x: at, y: at, size: side };
}

/**
 * A still avatar as an Android adaptive icon, a PNG `size` px square and full
 * bleed: on `plate`, a CSS color that the mask shapes, with the face in the
 * light theme inside the part no mask cuts (`ADAPTIVE_ICON_FACE`). For what
 * Android draws itself from an image: a shortcut, a person in a
 * notification. `size` is a whole number of px, at least 1; anything else
 * throws a `RangeError`.
 */
export function renderAvatarIcon(
  avatar: AvatarTokens,
  face: AvatarFace,
  plate: string,
  size: number,
): Uint8Array<ArrayBuffer> {
  const canvas = iconCanvas(size, plate);
  drawAvatar(canvas, avatar, face, "light", iconBox(size));
  return canvas.png();
}

/** A room's avatar as an adaptive icon, as `renderAvatarIcon` draws a bot's. */
export function renderRoomIcon(
  members: ReadonlyArray<AvatarTokens>,
  face: AvatarFace,
  plate: string,
  size: number,
): Uint8Array<ArrayBuffer> {
  const canvas = iconCanvas(size, plate);
  drawRoomAvatar(canvas, members, face, "light", iconBox(size));
  return canvas.png();
}
