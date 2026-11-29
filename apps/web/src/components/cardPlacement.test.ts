// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vite-plus/test";
import { CARD_GAP, CARD_MARGIN, placeCard } from "./cardPlacement";

// Its own face's center 48 px in from its left edge, and 60 px down.
const card = { width: 328, height: 300, face: { x: 48, y: 60 } };
const window = { width: 1280, height: 800 };

describe("where a bot's card stands", () => {
  it("covers the face, its own face where the small one was, and grows from there", () => {
    const face = { x: 300, y: 200, width: 40, height: 40 };
    expect(placeCard(face, card, window)).toEqual({ x: 272, y: 160, origin: { x: 48, y: 60 } });
  });

  it("moves in from the left edge only as far as it must, still growing from the face", () => {
    const face = { x: 18, y: 200, width: 40, height: 40 };
    const placed = placeCard(face, card, window);
    expect(placed.x).toBe(CARD_MARGIN);
    expect(placed.y).toBe(160);
    expect(placed.origin).toEqual({ x: 38 - CARD_MARGIN, y: 60 });
  });

  it("moves in from the right edge, so none of it is cut off", () => {
    const face = { x: 1250, y: 200, width: 24, height: 24 };
    expect(placeCard(face, card, window).x).toBe(window.width - CARD_MARGIN - card.width);
  });

  it("rises from the bottom edge, so all of it shows", () => {
    const face = { x: 300, y: 760, width: 28, height: 28 };
    const placed = placeCard(face, card, window);
    expect(placed.y).toBe(window.height - CARD_MARGIN - card.height);
    expect(placed.origin.y).toBe(774 - placed.y);
  });

  it("drops under a face at the top, lined up with it, rather than hide it", () => {
    const face = { x: 360, y: 12, width: 32, height: 32 };
    expect(placeCard(face, card, window)).toEqual({
      x: 360,
      y: 44 + CARD_GAP,
      origin: { x: 16, y: 0 },
    });
  });

  it("keeps to the margins in a window smaller than the card", () => {
    const face = { x: 100, y: 100, width: 40, height: 40 };
    const placed = placeCard(face, card, { width: 300, height: 260 });
    expect(placed).toMatchObject({ x: CARD_MARGIN, y: CARD_MARGIN });
  });

  it("opened from the keyboard, stands under the focused control, off it", () => {
    const face = { x: 20, y: 200, width: 40, height: 40 };
    const row = { x: 8, y: 196, width: 300, height: 56 };
    expect(placeCard(face, card, window, row)).toMatchObject({ x: 20, y: 252 + CARD_GAP });
  });

  it("opened from the keyboard near the bottom, stands over the focused control", () => {
    const face = { x: 20, y: 700, width: 40, height: 40 };
    const row = { x: 8, y: 696, width: 300, height: 56 };
    expect(placeCard(face, card, window, row).y).toBe(696 - CARD_GAP - card.height);
  });
});
