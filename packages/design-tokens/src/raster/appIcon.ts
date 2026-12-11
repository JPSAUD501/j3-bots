// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The app's icons and the tray's, drawn from the icon art (`iconArt`): the
 * pair on its plate, or the pair alone where there is no plate. Each
 * platform's icon is one of the forms below; which one, at what size, is the
 * caller's.
 */
import {
  iconArt,
  type BotDrawing,
  type IconArt,
  type PairBot,
  type PairDrawing,
  type WindowDrawing,
} from "../appIconArt.ts";
import { avatarFrame, type AvatarMatrix } from "../avatar.ts";
import { stillFace } from "../avatarMotion.ts";
import { glanceToward } from "../avatarPersonality.ts";
import { avatarShapes } from "../avatarShapes.ts";
import { avatarEye, botPalette } from "../botPalette.ts";
import { mixOklab, parseColor, toSrgb8 } from "../color.ts";
import { colors, type Themed } from "../tokens.ts";
import {
  Canvas,
  flattenPath,
  isPixelCount,
  mapSubpaths,
  type Paint,
  type Point,
  type Rgb,
  type Subpath,
} from "./canvas.ts";

/** What lies under the pair. */
export type AppIconPlate =
  /** Nothing: the system draws its own background, or none. */
  | { readonly kind: "none" }
  /** The plate over the whole image, for a system that cuts the icon's outline itself. */
  | { readonly kind: "square" }
  /**
   * The plate as a square with rounded corners, inset by `inset` of the
   * image's side on every edge, for a system that shows the icon as given.
   */
  | { readonly kind: "rounded"; readonly inset: number };

export interface AppIcon {
  /** The image's side, in px: a whole number, at least 1. */
  readonly size: number;
  readonly plate: AppIconPlate;
  /**
   * What spans `width` of the image, centered: the plate's own square, in
   * which each drawing places the pair, and which the pair's bodies run past
   * at its bottom as far as the image goes; or the pair alone, from edge to
   * edge of what it draws, cut straight where the plate's bottom edge would be.
   */
  readonly framing: "plate" | "pair";
  /** The framed square's side, as a share of the image's. */
  readonly width: number;
  /**
   * What is drawn over the plate. Without one, the pair in its colors.
   * `"silhouette"` is the pair in white, its eyes and smiles cut out, for an
   * icon the system tints from its alpha alone: Android's monochrome and
   * notification icons, iOS's tinted one. `"none"` leaves the plate alone,
   * for a layer that lies under a pair drawn apart.
   */
  readonly mark?: "silhouette" | "none";
}

/** Linux and Windows show an icon as given: its plate is inset by a sixteenth. */
const DESKTOP_INSET = 1 / 16;
/**
 * Below this side, in px, the plate fills the image: the sizes a taskbar, a
 * title bar, a menu or a browser's tab draws, where the small drawings are
 * made for the whole square and a margin would take a px from each edge.
 */
const DESKTOP_MARGIN_FROM = 64;
/** macOS's icon grid: a 824 px plate centered in 1024 px. */
const MAC_INSET = 100 / 1024;

/** The icon on a rounded plate inset by `inset` of its side on every edge, `size` px square. */
export const rounded = (size: number, inset: number): AppIcon => ({
  size,
  plate: { kind: "rounded", inset },
  framing: "plate",
  width: 1 - 2 * inset,
});

/** The desktop app's icon on Linux and Windows, and the web's, `size` px square. */
export const desktopIcon = (size: number): AppIcon =>
  rounded(size, size < DESKTOP_MARGIN_FROM ? 0 : DESKTOP_INSET);

/** The desktop app's icon on macOS, on its icon grid, `size` px square. */
export const macIcon = (size: number): AppIcon => rounded(size, MAC_INSET);

/**
 * How much wider than the circle a mask is sure to show the square it shows
 * is: Android shows the middle 72 dp of an adaptive icon's 108, and only the
 * middle 66 dp for sure.
 */
const MASK_SHOWN = 72 / 66;

/**
 * The plate's square, as a share of the image, for an icon a system cuts
 * with a mask of any shape whose sure circle is `safe` of the image across:
 * the square a mask shows. The pair stands in it as on a plate, its faces
 * and lights inside the sure circle, and its bodies run on past the plate to
 * the image's edge, so they come in over the bottom of whatever the mask is.
 */
export const masked = (safe: number): number => safe * MASK_SHOWN;

/** A web app's maskable icon, `size` px square: the plate over all of it, its sure circle 80% across. */
export const maskableIcon = (size: number): AppIcon => ({
  size,
  plate: { kind: "square" },
  framing: "plate",
  width: masked(0.8),
});

/** A rounded plate's corner radius, as a share of its side: the curve of a macOS or iOS icon. */
const PLATE_RADIUS = 0.2237;

/** Where the plate's bottom edge is, in its units: what cuts the pair where no plate does. */
const PLATE_BOTTOM = 100;

/** How far below its eye a bot's body runs on, in the avatar's units: past any image. */
const TRUNK = 400;

const srgb = (value: string): Rgb => toSrgb8(parseColor(value));

const WHITE: Rgb = [255, 255, 255];

/** A rectangle of the image, in px. */
interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** A square of the image, in px: its top left corner and its side. */
interface Square {
  readonly x: number;
  readonly y: number;
  readonly size: number;
}

/** The subpaths of a rectangle, its corners rounded by `r`, clockwise. */
function roundedRect({ x, y, width, height }: Rect, r: number) {
  const right = x + width;
  const bottom = y + height;
  return flattenPath(
    [
      `M${x + r} ${y}`,
      `L${right - r} ${y}`,
      `A${r} ${r} 0 0 1 ${right} ${y + r}`,
      `L${right} ${bottom - r}`,
      `A${r} ${r} 0 0 1 ${right - r} ${bottom}`,
      `L${x + r} ${bottom}`,
      `A${r} ${r} 0 0 1 ${x} ${bottom - r}`,
      `L${x} ${y + r}`,
      `A${r} ${r} 0 0 1 ${x + r} ${y}Z`,
    ].join(""),
  );
}

const roundedSquare = ({ x, y, size }: Square, r: number) =>
  roundedRect({ x, y, width: size, height: size }, r);

const circlePath = ({ x, y }: Point, r: number) =>
  `M${x - r} ${y}A${r} ${r} 0 1 1 ${x + r} ${y}A${r} ${r} 0 1 1 ${x - r} ${y}Z`;

const circle = (at: Point, r: number) => flattenPath(circlePath(at, r));

/** The drawing an icon `size` px square takes: the largest made for a side no larger than its own. */
const drawingAt = (art: IconArt, size: number): PairDrawing =>
  art.drawings.findLast((drawing) => size >= drawing.from) ?? art.drawings[0];

/** The colors the pair is drawn in, or `"clear"` for a part cut out of what is under it. */
interface PairInk {
  readonly body: (bot: PairBot) => Rgb;
  readonly light: (bot: PairBot) => Rgb;
  readonly lens: Rgb | "clear";
  readonly pupil: Rgb;
  /** The glint, or none. */
  readonly glint: Rgb | null;
  readonly smile: Rgb | "clear";
  /** The glow's color around each bot's light, or `null` for none. */
  readonly glow: ((bot: PairBot) => Rgb) | null;
}

/**
 * The pair's colors in `theme`, for `drawing`. On a dark ground a light is
 * lit, its bot's color taken toward white, and glows where the drawing does.
 */
function inkOf(art: IconArt, drawing: PairDrawing, theme: keyof Themed): PairInk {
  const body = (bot: PairBot) => srgb(botPalette[bot.color][theme]);
  return {
    body,
    light:
      theme === "dark"
        ? (bot) => srgb(mixOklab(botPalette[bot.color].dark, "#ffffff", 1 - art.lit))
        : body,
    lens: srgb(avatarEye.lens),
    pupil: srgb(avatarEye.pupil),
    glint: srgb(avatarEye.lens),
    smile: srgb(avatarEye.pupil),
    glow: drawing.glow && theme === "dark" ? body : null,
  };
}

/** In white, its eyes and smiles cut out: a system that tints an icon reads its alpha alone. */
const SILHOUETTE: PairInk = {
  body: () => WHITE,
  light: () => WHITE,
  lens: "clear",
  pupil: WHITE,
  glint: null,
  smile: "clear",
  glow: null,
};

/** Where each of the pair looks, each axis -1 to 1. */
interface Gazes {
  readonly back: Point;
  readonly front: Point;
}

/** The pair's gaze in `drawing`: at each other, or up and a little toward each other. */
function gazesOf(art: IconArt, drawing: PairDrawing): Gazes {
  if (art.gaze === "up") return { back: { x: 0.25, y: -0.85 }, front: { x: -0.25, y: -0.85 } };
  return {
    back: glanceToward(drawing.back, drawing.front, 1),
    front: glanceToward(drawing.front, drawing.back, 1),
  };
}

/** The light at rest, whose radius `AvatarFace.lightScale` scales. */
const AVATAR_LIGHT = 4.8;

const apply = (m: AvatarMatrix, p: Point): Point => ({
  x: m[0] * p.x + m[2] * p.y + m[4],
  y: m[1] * p.x + m[3] * p.y + m[5],
});

/** The geometry of one of the pair, placed on the image, for whatever draws it. */
interface PlacedBot {
  readonly bot: PairBot;
  readonly drawing: BotDrawing;
  /** How many px of the image one of the avatar's units spans. */
  readonly unit: number;
  /** Its body and the trunk that carries it on below the plate, as one outline. */
  readonly body: ReadonlyArray<Subpath>;
  /** How wide the body's rounding outline is, in px. */
  readonly outline: number;
  readonly stalk: ReadonlyArray<Subpath>;
  readonly light: Point;
  /** One of the eye's units, in px, and the eye's parts on the image. */
  readonly eyeUnit: number;
  readonly lens: ReadonlyArray<Subpath>;
  readonly pupil: ReadonlyArray<Subpath>;
  readonly glint: ReadonlyArray<Subpath>;
  readonly smile: ReadonlyArray<Subpath>;
}

/**
 * Where a horizontal line `y` crosses the outline: its leftmost and
 * rightmost crossings, or `null` where it misses it.
 */
function spanAt(outline: ReadonlyArray<Subpath>, y: number) {
  const xs = outline.flatMap(({ points }) =>
    points.flatMap((a, i) => {
      const b = points[(i + 1) % points.length] ?? a;
      if (a.y === b.y || y < Math.min(a.y, b.y) || y > Math.max(a.y, b.y)) return [];
      return [a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x)];
    }),
  );
  return xs.length === 0 ? null : { left: Math.min(...xs), right: Math.max(...xs) };
}

/**
 * One of the pair on the image: its avatar's own geometry (`avatarFrame`) at
 * rest, looking along `gaze`, with the eye, the antenna and the smile the
 * drawing sets, placed so its eye's middle is where the drawing puts it on
 * the plate's square, `box`. Its body runs on below its eye as wide as it is
 * there, so the plate's edge, not its feet, is where it ends.
 */
function placeBot(bot: PairBot, drawing: BotDrawing, box: Square, gaze: Point): PlacedBot {
  const shape = avatarShapes[bot.shape];
  const plateUnit = box.size / 100;
  const unit = (drawing.size / 100) * plateUnit;
  const face = {
    ...stillFace("idle"),
    gazeX: drawing.look?.x ?? gaze.x,
    gazeY: drawing.look?.y ?? gaze.y,
    pupil: drawing.pupil,
    smile: drawing.smile,
    antennaAngle: drawing.lean,
    antennaLength: drawing.antenna,
    lightScale: drawing.light / AVATAR_LIGHT,
  };
  // Drawn large, the frame takes no small avatar's proportions: the drawing sets those.
  const frame = avatarFrame(bot.shape, face, Math.max(64, drawing.size * box.size));
  const eyeAt: Point = { x: box.x + drawing.x * plateUnit, y: box.y + drawing.y * plateUnit };
  const origin = apply(frame.body, { x: shape.eye.x, y: frame.eye[5] });
  const onImage = (p: Point): Point => {
    const q = apply(frame.body, p);
    return { x: eyeAt.x + (q.x - origin.x) * unit, y: eyeAt.y + (q.y - origin.y) * unit };
  };
  const eyeScale = shape.eyeScale * drawing.eye;
  const eye: AvatarMatrix = [eyeScale, 0, 0, eyeScale, frame.eye[4], frame.eye[5]];
  const onEye = (d: string) => mapSubpaths(flattenPath(d), (p) => onImage(apply(eye, p)));
  const own = flattenPath(shape.path);
  const span = spanAt(own, shape.eye.y) ?? { left: shape.eye.x, right: shape.eye.x };
  const trunk = `M${span.left} ${shape.eye.y}L${span.right} ${shape.eye.y}L${span.right} ${shape.eye.y + TRUNK}L${span.left} ${shape.eye.y + TRUNK}Z`;
  const { pupil } = frame;
  return {
    bot,
    drawing,
    unit,
    body: mapSubpaths([...own, ...flattenPath(trunk)], onImage),
    outline: shape.outline * unit,
    stalk: mapSubpaths(flattenPath(frame.stalk), onImage),
    light: onImage(frame.light),
    eyeUnit: unit * eyeScale,
    lens: onEye(circlePath({ x: 0, y: 0 }, 14)),
    pupil: onEye(circlePath(pupil, pupil.r)),
    glint: drawing.glint
      ? onEye(
          circlePath({ x: pupil.x + pupil.r * 0.36, y: pupil.y - pupil.r * 0.38 }, pupil.r * 0.27),
        )
      : [],
    smile: frame.smile === "" ? [] : onEye(frame.smile),
  };
}

/** A bot's light while something waits on the operator: the waiting color, grown, in a clear band. */
interface LightOverride {
  readonly color: Rgb;
  readonly grow: number;
  /** How wide the clear band around it is, in the avatar's units. */
  readonly cut: number;
}

/** Draws one of the pair: its stalk, its body, its eye, its smile and its light. */
function drawBot(canvas: Canvas, placed: PlacedBot, ink: PairInk, light?: LightOverride) {
  const { bot, drawing, unit } = placed;
  const body = ink.body(bot);
  if (drawing.stalk > 0) canvas.stroke(placed.stalk, drawing.stalk * unit, body);
  canvas.fill(placed.body, body);
  canvas.stroke(placed.body, placed.outline, body);
  if (ink.lens === "clear") canvas.clear(placed.lens);
  else canvas.fill(placed.lens, ink.lens);
  canvas.fill(placed.pupil, ink.pupil);
  if (ink.glint !== null && placed.glint.length > 0) canvas.fill(placed.glint, ink.glint);
  if (placed.smile.length > 0) {
    const width = drawing.smileWidth * placed.eyeUnit;
    if (ink.smile === "clear") canvas.clearStroke(placed.smile, width);
    else canvas.stroke(placed.smile, width, ink.smile);
  }
  const radius = drawing.light * unit * (light?.grow ?? 1);
  if (light !== undefined) canvas.clear(circle(placed.light, radius + light.cut * unit));
  canvas.fill(circle(placed.light, radius), light?.color ?? ink.light(bot));
}

/** The glow under a bot's light, on the plate: its color fading out from the light. */
function drawGlow(canvas: Canvas, art: IconArt, placed: PlacedBot, color: Rgb) {
  const radius = placed.drawing.light * placed.unit * art.glow.reach;
  canvas.fill(circle(placed.light, radius), {
    kind: "radial",
    center: placed.light,
    radius,
    stops: [
      { offset: 0, color, opacity: art.glow.opacity },
      { offset: 1, color, opacity: 0 },
    ],
  });
}

/**
 * Draws the pair on `canvas`: the glow under both, the bot behind, then the
 * bot in front, parted from it by a clear band. With `lights`, both lights
 * are drawn as it says.
 */
function drawPair(
  canvas: Canvas,
  art: IconArt,
  drawing: PairDrawing,
  pair: { readonly back: PlacedBot; readonly front: PlacedBot },
  ink: PairInk,
  lights?: LightOverride,
) {
  if (ink.glow !== null) {
    for (const placed of [pair.back, pair.front]) {
      drawGlow(canvas, art, placed, ink.glow(placed.bot));
    }
  }
  const behind = new Canvas(canvas.width, canvas.height);
  drawBot(behind, pair.back, ink, lights);
  const plateUnit = pair.front.unit / (pair.front.drawing.size / 100);
  behind.clear(pair.front.body, pair.front.outline + 2 * drawing.gap * plateUnit);
  canvas.draw(behind);
  drawBot(canvas, pair.front, ink, lights);
}

/** The plate's paint for `drawing`: shaded down the plate's square, `box`, or flat. */
const platePaint = (art: IconArt, drawing: PairDrawing, box: Square): Paint =>
  drawing.plate === "flat"
    ? srgb(art.plate.flat)
    : {
        kind: "linear",
        from: { x: box.x, y: box.y },
        to: { x: box.x, y: box.y + box.size },
        stops: [
          { offset: 0, color: srgb(art.plate.top) },
          { offset: 1, color: srgb(art.plate.bottom) },
        ],
      };

/** The window's page, its corners rounded, where `window` puts it on the plate's square, `box`. */
const windowOutline = (window: WindowDrawing, box: Square) => {
  const unit = box.size / 100;
  return roundedRect(
    {
      x: box.x + window.x * unit,
      y: box.y + window.y * unit,
      width: window.width * unit,
      height: window.height * unit,
    },
    window.radius * unit,
  );
};

/** Draws J3 Browser's window on the plate's square, `box`: its page, its bar, its address and its dot. */
function drawWindow(canvas: Canvas, art: IconArt, window: WindowDrawing, box: Square, dot: Rgb) {
  const unit = box.size / 100;
  const page = windowOutline(window, box);
  const layer = new Canvas(canvas.width, canvas.height);
  layer.fill(page, srgb(art.window.page));
  const top = box.y + window.y * unit;
  const middle = top + (window.bar * unit) / 2;
  layer.fill(
    roundedRect(
      { x: box.x + window.x * unit, y: top, width: window.width * unit, height: window.bar * unit },
      0,
    ),
    srgb(art.window.bar),
  );
  if (window.address !== null) {
    const { x, width, height } = window.address;
    layer.fill(
      roundedRect(
        {
          x: box.x + x * unit,
          y: middle - (height * unit) / 2,
          width: width * unit,
          height: height * unit,
        },
        (height * unit) / 2,
      ),
      srgb(art.window.page),
    );
  }
  layer.fill(circle({ x: box.x + window.dot.x * unit, y: middle }, window.dot.r * unit), dot);
  layer.clip(page);
  canvas.draw(layer);
}

/** A square around what the pair draws above the plate's bottom edge, in the plate's units. */
function pairBounds(
  pair: { readonly back: PlacedBot; readonly front: PlacedBot },
  box: Square,
): Square {
  const bottom = box.y + (PLATE_BOTTOM * box.size) / 100;
  const parts = [pair.back, pair.front].flatMap((placed) => {
    const r = placed.drawing.light * placed.unit;
    const above = placed.body.flatMap(({ points }) => points).filter((p) => p.y <= bottom);
    const half = placed.outline / 2;
    return [
      { left: placed.light.x - r, right: placed.light.x + r, top: placed.light.y - r },
      ...above.map((p) => ({ left: p.x - half, right: p.x + half, top: p.y - half })),
    ];
  });
  const left = Math.min(...parts.map((p) => p.left));
  const right = Math.max(...parts.map((p) => p.right));
  const top = Math.min(...parts.map((p) => p.top));
  const size = Math.max(right - left, bottom - top);
  return { x: (left + right - size) / 2, y: (top + bottom - size) / 2, size };
}

/**
 * The pair framed on its own: placed on a plate's square, `box`, then moved
 * and scaled so that what it draws above that square's bottom edge spans
 * `frame`, which the pair is cut at the bottom of.
 */
function framedPair(art: IconArt, drawing: PairDrawing, frame: Square, gazes: Gazes) {
  const place = (box: Square) => ({
    back: placeBot(art.pair.back, drawing.back, box, gazes.back),
    front: placeBot(art.pair.front, drawing.front, box, gazes.front),
  });
  const unit: Square = { x: 0, y: 0, size: 100 };
  const bounds = pairBounds(place(unit), unit);
  const scale = frame.size / bounds.size;
  const box: Square = {
    x: frame.x - bounds.x * scale,
    y: frame.y - bounds.y * scale,
    size: 100 * scale,
  };
  const cut = box.y + (PLATE_BOTTOM * box.size) / 100;
  return { pair: place(box), cut };
}

const sized = (size: number) => {
  if (!isPixelCount(size)) {
    throw new RangeError(`An icon's size is a whole number of px, at least 1, not ${size}.`);
  }
  return size;
};

/** Clears everything below the line `y`, as a cut across the image. */
function cutBelow(canvas: Canvas, y: number) {
  canvas.clip(roundedRect({ x: 0, y: 0, width: canvas.width, height: y }, 0));
}

/**
 * The icon as a PNG, in the drawing its size takes, with that drawing's
 * window when it has one and the icon is framed on the plate's square. A
 * `size` that is not a whole number of px, at least 1, throws a `RangeError`.
 */
export function renderAppIcon(icon: AppIcon, art: IconArt = iconArt): Uint8Array<ArrayBuffer> {
  const size = sized(icon.size);
  const { plate, framing, width, mark } = icon;
  const canvas = new Canvas(size, size);
  const drawing = drawingAt(art, size);
  const side = size * width;
  const box: Square = { x: (size - side) / 2, y: (size - side) / 2, size: side };
  if (plate.kind !== "none")
    canvas.fill(roundedSquare({ x: 0, y: 0, size }, 0), platePaint(art, drawing, box));
  if (mark !== "none") {
    // In its colors the pair is the plate's, whose ground is dark, with a plate or without.
    const ink = mark === "silhouette" ? SILHOUETTE : inkOf(art, drawing, "dark");
    const gazes = gazesOf(art, drawing);
    if (framing === "plate") {
      const pair = {
        back: placeBot(art.pair.back, drawing.back, box, gazes.back),
        front: placeBot(art.pair.front, drawing.front, box, gazes.front),
      };
      // The window stands on the plate's square, and the pair peeks over the bottom of its page.
      if (drawing.window !== undefined) {
        // The page is a light canvas: there the pair takes the light theme's colors.
        const onPage = mark === "silhouette" ? SILHOUETTE : inkOf(art, drawing, "light");
        drawWindow(canvas, art, drawing.window, box, onPage.body(art.pair.front));
        const layer = new Canvas(size, size);
        drawPair(layer, art, drawing, pair, onPage);
        layer.clip(windowOutline(drawing.window, box));
        canvas.draw(layer);
      } else drawPair(canvas, art, drawing, pair, ink);
    } else {
      const { pair, cut } = framedPair(art, drawing, box, gazes);
      const layer = new Canvas(size, size);
      drawPair(layer, art, drawing, pair, ink);
      cutBelow(layer, cut);
      canvas.draw(layer);
    }
  }
  // Clipped once, as one shape, so the plate's edge is as soft as it would be alone.
  if (plate.kind === "rounded") {
    const outline: Square = { x: size * plate.inset, y: size * plate.inset, size: box.size };
    canvas.clip(roundedSquare(outline, outline.size * PLATE_RADIUS));
  }
  return canvas.png();
}

/**
 * The tray's lights while something waits on the operator: the waiting
 * color, grown by `grow`, in a clear band `cut` wide, in the avatar's units.
 * It changes the lights' size and the shape around them as well as their
 * color, since on Linux and Windows nothing beside the tray says it.
 */
const TRAY_ATTENTION = { grow: 1.35, cut: 2.6 } as const;

/**
 * The tray's icon as a PNG on a clear background: the pair alone in `theme`,
 * the one the system draws its tray in, placed as on a plate that fills the
 * image, so it keeps the drawing's whole px, and cut by the image's bottom
 * edge. While something waits on the operator both turn to look out at them
 * and their lights take the waiting color, grown in a clear band
 * (`TRAY_ATTENTION`). It is `size` px square on screen and `scale` pixels to
 * the px, and takes the drawing of its size on screen. Sides that are not a
 * whole number of px, at least 1, throw a `RangeError`.
 */
export function renderTrayIcon(
  attention: boolean,
  theme: keyof Themed,
  size: number,
  scale: number = 1,
  art: IconArt = iconArt,
) {
  const side = sized(sized(size) * scale);
  const canvas = new Canvas(side, side);
  const drawing = drawingAt(art, size);
  const box: Square = { x: 0, y: 0, size: side };
  const gazes = attention ? { back: { x: 0, y: 0 }, front: { x: 0, y: 0 } } : gazesOf(art, drawing);
  const pair = {
    back: placeBot(art.pair.back, drawing.back, box, gazes.back),
    front: placeBot(art.pair.front, drawing.front, box, gazes.front),
  };
  const lights = attention
    ? { color: srgb(colors.waiting[theme]), grow: TRAY_ATTENTION.grow, cut: TRAY_ATTENTION.cut }
    : undefined;
  drawPair(canvas, art, drawing, pair, inkOf(art, drawing, theme), lights);
  return canvas.png();
}
