// SPDX-License-Identifier: AGPL-3.0-or-later

// What the person draws on a screenshot, in the picture's own pixels, and how
// it is drawn: on the editor's canvas as they draw, and on the picture they
// copy or save, cut to the area they picked.

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

/**
 * A mark on the picture. `unit` is how many of the picture's pixels a pixel
 * on screen was as it was drawn, so a line is as thick to the eye however
 * large the picture is.
 */
export type Mark =
  | {
      readonly _tag: "stroke";
      readonly kind: "pen" | "highlighter";
      readonly color: string;
      readonly unit: number;
      readonly points: ReadonlyArray<Point>;
    }
  | {
      readonly _tag: "arrow";
      readonly color: string;
      readonly unit: number;
      readonly from: Point;
      readonly to: Point;
    }
  | {
      readonly _tag: "text";
      readonly color: string;
      readonly unit: number;
      readonly at: Point;
      readonly text: string;
    };

const PEN_WIDTH = 3;
const HIGHLIGHTER_WIDTH = 18;
const HIGHLIGHTER_ALPHA = 0.4;
const ARROW_WIDTH = 3;
const ARROW_HEAD = 14;
export const TEXT_SIZE = 20;
export const TEXT_FONT = "ui-sans-serif, system-ui, sans-serif";

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** `point` kept inside a picture of `size`. */
const within = (point: Point, size: Size): Point => ({
  x: clamp(point.x, 0, size.width),
  y: clamp(point.y, 0, size.height),
});

/** The area between two corners, whichever way it was dragged, inside a picture of `size`, in whole pixels. */
export const rectBetween = (one: Point, other: Point, size: Size): Rect => {
  const a = within(one, size);
  const b = within(other, size);
  const x = Math.round(Math.min(a.x, b.x));
  const y = Math.round(Math.min(a.y, b.y));
  return {
    x,
    y,
    width: Math.round(Math.max(a.x, b.x)) - x,
    height: Math.round(Math.max(a.y, b.y)) - y,
  };
};

/** `rect` moved by `by`, kept whole inside a picture of `size`. */
export const rectMoved = (rect: Rect, by: Point, size: Size): Rect => ({
  ...rect,
  x: Math.round(clamp(rect.x + by.x, 0, size.width - rect.width)),
  y: Math.round(clamp(rect.y + by.y, 0, size.height - rect.height)),
});

export type Corner = "nw" | "ne" | "sw" | "se";

/** The corner across `rect` from `corner`, which stays put as `corner` is dragged. */
export const oppositeOf = (rect: Rect, corner: Corner): Point => ({
  x: corner === "nw" || corner === "sw" ? rect.x + rect.width : rect.x,
  y: corner === "nw" || corner === "ne" ? rect.y + rect.height : rect.y,
});

/** The two lines of an arrow's head, at `to`, for a shaft from `from`. */
const arrowHead = (from: Point, to: Point, length: number): readonly [Point, Point] => {
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const spread = Math.PI / 7;
  const side = (turn: number): Point => ({
    x: to.x - length * Math.cos(angle + turn),
    y: to.y - length * Math.sin(angle + turn),
  });
  return [side(spread), side(-spread)];
};

type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const line = (context: Context, points: ReadonlyArray<Point>) => {
  const [first, ...rest] = points;
  if (first === undefined) return;
  context.beginPath();
  context.moveTo(first.x, first.y);
  // A single point is a dot: a line to itself, with round caps.
  if (rest.length === 0) context.lineTo(first.x, first.y);
  for (const point of rest) context.lineTo(point.x, point.y);
  context.stroke();
};

/** Draws `mark` on `context`, in the picture's pixels. */
export const drawMark = (context: Context, mark: Mark) => {
  context.save();
  context.strokeStyle = mark.color;
  context.fillStyle = mark.color;
  context.lineCap = "round";
  context.lineJoin = "round";
  switch (mark._tag) {
    case "stroke":
      if (mark.kind === "highlighter") {
        // A whole stroke at once, so it is as light where it crosses itself.
        context.globalAlpha = HIGHLIGHTER_ALPHA;
        context.lineCap = "butt";
        context.lineWidth = HIGHLIGHTER_WIDTH * mark.unit;
      } else context.lineWidth = PEN_WIDTH * mark.unit;
      line(context, mark.points);
      break;
    case "arrow": {
      context.lineWidth = ARROW_WIDTH * mark.unit;
      line(context, [mark.from, mark.to]);
      const [left, right] = arrowHead(mark.from, mark.to, ARROW_HEAD * mark.unit);
      line(context, [left, mark.to, right]);
      break;
    }
    case "text":
      context.font = `600 ${TEXT_SIZE * mark.unit}px ${TEXT_FONT}`;
      context.textBaseline = "top";
      context.fillText(mark.text, mark.at.x, mark.at.y);
      break;
  }
  context.restore();
};

/** The picture with every mark on it, cut to `crop`, or whole, as a PNG. */
export const pictureOf = async (
  image: ImageBitmap,
  marks: ReadonlyArray<Mark>,
  crop: Rect | null,
): Promise<Uint8Array> => {
  const area = crop ?? { x: 0, y: 0, width: image.width, height: image.height };
  const canvas = new OffscreenCanvas(Math.max(1, area.width), Math.max(1, area.height));
  const context = canvas.getContext("2d");
  if (context === null) throw new Error("The picture could not be drawn.");
  context.translate(-area.x, -area.y);
  context.drawImage(image, 0, 0);
  for (const mark of marks) drawMark(context, mark);
  const blob = await canvas.convertToBlob({ type: "image/png" });
  return new Uint8Array(await blob.arrayBuffer());
};
