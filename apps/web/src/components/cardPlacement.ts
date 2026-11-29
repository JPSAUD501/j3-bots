// SPDX-License-Identifier: AGPL-3.0-or-later

/** A box on the page, from its top-left corner, in CSS pixels. */
export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

/** A point on the page or in the card, in CSS pixels. */
export interface Point {
  readonly x: number;
  readonly y: number;
}

/** The card's size, and where its own face's center is from its top-left corner. */
export interface CardShape extends Size {
  readonly face: Point;
}

/** Where the card stands, from its top-left corner, and the point in it that it grows from. */
export interface CardPlacement extends Point {
  readonly origin: Point;
}

/** How far the card keeps from the window's edges, and from a face it drops under. */
export const CARD_MARGIN = 12;
export const CARD_GAP = 6;

const fit = (start: number, length: number, room: number) =>
  Math.max(CARD_MARGIN, Math.min(start, room - CARD_MARGIN - length));

const within = (value: number, length: number) => Math.max(0, Math.min(length, value));

/**
 * Where a bot's card stands over the face that opened it. It covers the face,
 * its own face where the small one was, so the pointer is already on it.
 * Near the window's edges it moves only as far as it must to stay whole:
 * along the edge at the sides and the bottom; at the top, where it would
 * hide what it came from, it drops under the face, lined up with it.
 *
 * Opened from the keyboard, it keeps clear of the control that has focus
 * (`focused`): under it, or over it where there is no room below.
 */
export function placeCard(
  face: Box,
  card: CardShape,
  window: Size,
  focused: Box | null = null,
): CardPlacement {
  const center = { x: face.x + face.width / 2, y: face.y + face.height / 2 };
  const over = focused === null && center.y - card.face.y >= CARD_MARGIN;
  const x = fit(over ? center.x - card.face.x : face.x, card.width, window.width);
  const y = fit(
    over ? center.y - card.face.y : clearOf(focused ?? face, card, window),
    card.height,
    window.height,
  );
  return {
    x,
    y,
    origin: { x: within(center.x - x, card.width), y: within(center.y - y, card.height) },
  };
}

/** Where the card's top goes to stay off `box`: under it, or over it where only that has room. */
function clearOf(box: Box, card: Size, window: Size) {
  const under = box.y + box.height + CARD_GAP;
  const above = box.y - CARD_GAP - card.height;
  const fitsUnder = under + card.height <= window.height - CARD_MARGIN;
  return !fitsUnder && above >= CARD_MARGIN ? above : under;
}
