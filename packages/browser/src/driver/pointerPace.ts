// SPDX-License-Identifier: AGPL-3.0-or-later
import { moveArrival, moveResponse, pointer } from "@j3-bots/design-tokens";

/** A point on the page, in its CSS pixels. */
interface Point {
  readonly x: number;
  readonly y: number;
}

/** A move this short is no move, in px: the drawn pointer is there at once. */
const NO_MOVE = 0.5;

/**
 * How long, in seconds, the bot's pointer drawn for someone takes to arrive
 * at `to` from `from`, where its drawing last showed it, in a viewport of
 * `viewport`'s size: as the drawing moves it (`pointerMotion.ts` in the
 * client runtime), on the same tempo. With no `from`, the drawing starts the
 * pointer over, and it comes in from behind its arrow.
 */
export const pointerArrival = (
  from: Point | null,
  to: Point,
  viewport: { readonly width: number; readonly height: number },
): number => {
  if (from === null) return moveArrival(pointer.arriveResponse);
  const distance = Math.hypot(to.x - from.x, to.y - from.y);
  if (distance < NO_MOVE) return 0;
  const diagonal = Math.max(1, Math.hypot(viewport.width, viewport.height));
  return moveArrival(moveResponse(distance / diagonal));
};
