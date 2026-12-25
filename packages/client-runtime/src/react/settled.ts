// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Bot, BotId } from "@j3-bots/contracts";
import { useMemo, useState } from "react";

/**
 * `value`, or the one this gave before while `same` finds the two alike, so
 * what reads it draws again only when what it reads changed. The roster
 * changes with every entry of every conversation, and a bot with each step of
 * its work; what names or draws a bot changes far less.
 */
export function useSettled<T>(value: T, same: (kept: T, next: T) => boolean): T {
  const [kept, setKept] = useState(value);
  if (kept === value || same(kept, value)) return kept;
  setKept(value);
  return value;
}

/** Whether two maps of names hold the same names by the same keys. */
export const sameNames = <K>(kept: ReadonlyMap<K, string>, next: ReadonlyMap<K, string>): boolean =>
  kept.size === next.size && [...next].every(([key, name]) => kept.get(key) === name);

/** What names and draws a bot beside what it said: its face, its name and its title. */
export interface BotProfileOf {
  readonly id: BotId;
  readonly profile: Pick<Bot["profile"], "name" | "title" | "avatar">;
}

const sameProfiles = (
  kept: ReadonlyMap<BotId, BotProfileOf>,
  next: ReadonlyMap<BotId, BotProfileOf>,
): boolean => {
  if (kept.size !== next.size) return false;
  for (const [id, { profile }] of next) {
    const before = kept.get(id)?.profile;
    if (
      before === undefined ||
      before.name !== profile.name ||
      before.title !== profile.title ||
      before.avatar.shape !== profile.avatar.shape ||
      before.avatar.color !== profile.avatar.color
    )
      return false;
  }
  return true;
};

/**
 * `bots` as their messages name and draw them. It changes only when one of
 * them is renamed, retitled or drawn anew, or comes or goes, not with what a
 * bot does.
 */
export const useSettledProfiles = (
  bots: ReadonlyMap<BotId, Bot>,
): ReadonlyMap<BotId, BotProfileOf> =>
  useSettled(
    useMemo(
      () =>
        new Map<BotId, BotProfileOf>(
          [...bots.values()].map((bot) => [bot.id, { id: bot.id, profile: bot.profile }] as const),
        ),
      [bots],
    ),
    sameProfiles,
  );
