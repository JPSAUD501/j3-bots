// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  arrangedOrder,
  arrangeRoster,
  type BotItem,
  filterRoster,
  orderRoster,
} from "@j3-bots/client-runtime/presentation";
import type { BotId, Pins, RosterItem, Section } from "@j3-bots/contracts";

const isBot = (item: RosterItem): item is BotItem => item._tag === "bot";

/** The roster's bots in the order the main window lists them, those in a folded section too. */
export const listedBots = (
  roster: ReadonlyArray<RosterItem>,
  sections: ReadonlyArray<Section> | null,
  pins: Pins | null,
): ReadonlyArray<BotItem> =>
  arrangedOrder(
    arrangeRoster(orderRoster(roster), sections ?? [], pins === null ? null : { pins, apps: null }),
    () => false,
  ).filter(isBot);

/**
 * Those of `roster` that `query` finds: in the order of `bots`, then the
 * hidden ones, in the order the roster had them as the search `opened`.
 */
export function foundBots(
  roster: ReadonlyArray<RosterItem>,
  query: string,
  bots: ReadonlyArray<BotItem>,
  opened: ReadonlyArray<RosterItem>,
): ReadonlyArray<BotItem> {
  const held = new Set([...bots, ...orderRoster(opened).filter(isBot)].map(({ bot }) => bot.id));
  return inHeldOrder([...held], orderRoster(filterRoster(roster, query)).filter(isBot));
}

/** `bots` in the order `held` has them, and after them those that came since. */
export function inHeldOrder(
  held: ReadonlyArray<BotId>,
  bots: ReadonlyArray<BotItem>,
): ReadonlyArray<BotItem> {
  const byId = new Map(bots.map((item) => [item.bot.id, item]));
  const kept = held.flatMap((id) => byId.get(id) ?? []);
  const known = new Set(held);
  return [...kept, ...bots.filter((item) => !known.has(item.bot.id))];
}

/** The bot `by` places after `chosen`, going round. */
export function botBeside(
  bots: ReadonlyArray<BotItem>,
  chosen: BotId,
  by: 1 | -1,
): BotItem | undefined {
  const at = bots.findIndex((item) => item.bot.id === chosen);
  return at === -1 ? bots[0] : bots[(at + by + bots.length) % bots.length];
}

/**
 * The faces the strip shows where `fits` stand side by side: all of them when
 * they fit, else the first ones, leaving room for the button of the rest. The
 * chosen bot is always among them: from further down the list, it takes the
 * last place.
 */
export function stripFaces(
  bots: ReadonlyArray<BotItem>,
  chosen: BotId,
  fits: number,
): { readonly faces: ReadonlyArray<BotItem>; readonly more: boolean } {
  if (bots.length <= fits) return { faces: bots, more: false };
  const first = bots.slice(0, Math.max(1, fits - 1));
  const last = first.some((item) => item.bot.id === chosen)
    ? undefined
    : bots.find((item) => item.bot.id === chosen);
  return { faces: last === undefined ? first : [...first.slice(0, -1), last], more: true };
}
