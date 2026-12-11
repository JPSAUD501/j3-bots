// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Where one face sits in a room's picture, as shares of the picture's side
 * from its top left: `x`, `y` and the face's own side, `size`. A face marked
 * `cutout` is drawn over one before it and is cut out of it by a band of what
 * the picture sits on.
 */
export interface RoomSlot {
  readonly x: number;
  readonly y: number;
  readonly size: number;
  readonly cutout: boolean;
}

/**
 * A room's picture for its number of members (decision 0147), the same on
 * every client and in the faces the server draws: the members' faces in
 * `faces`, in the room's order, drawn one after the other; and, for a room
 * of more than four, the members it leaves out as a "+N" chip in the last
 * place (`more`).
 */
export interface RoomPicture {
  readonly faces: ReadonlyArray<RoomSlot>;
  readonly more: { readonly slot: RoomSlot; readonly count: number } | null;
}

/** Two faces overlap corner to corner, each this share of the side. */
const PAIR = 0.68;
/** Three stand in a triangle, the first on top, each this share of the side. */
const TRIO = 0.56;
/** Four sit in a grid of two by two, each this share of the side, apart by what is left. */
const QUAD = 0.47;

const slot = (x: number, y: number, size: number, cutout = false): RoomSlot => ({
  x,
  y,
  size,
  cutout,
});

const PICTURES: ReadonlyArray<ReadonlyArray<RoomSlot>> = [
  [],
  [slot(0, 0, PAIR)],
  [slot(0, 0, PAIR), slot(1 - PAIR, 1 - PAIR, PAIR, true)],
  [
    slot((1 - TRIO) / 2, 0, TRIO),
    slot(0, 1 - TRIO, TRIO, true),
    slot(1 - TRIO, 1 - TRIO, TRIO, true),
  ],
  [
    slot(0, 0, QUAD),
    slot(1 - QUAD, 0, QUAD),
    slot(0, 1 - QUAD, QUAD),
    slot(1 - QUAD, 1 - QUAD, QUAD),
  ],
];

const GRID = PICTURES[4] ?? [];

/**
 * The picture of a room of `count` members: two overlapping corner to
 * corner, three in a triangle, four in a grid of two by two; past four, the
 * first three in the grid and "+N" in its last place. One member alone, as a
 * room whose others are not known yet shows, takes the first of two places.
 */
export function roomPicture(count: number): RoomPicture {
  const known = Math.max(0, Math.floor(count));
  if (known <= 4) return { faces: PICTURES[known] ?? [], more: null };
  const last = GRID[3] ?? slot(1 - QUAD, 1 - QUAD, QUAD);
  return { faces: GRID.slice(0, 3), more: { slot: last, count: known - 3 } };
}
