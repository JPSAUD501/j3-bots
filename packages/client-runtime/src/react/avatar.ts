// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics globalTimers:off -- React hooks, which run on the platform's timers, outside any Effect program.
// @effect-diagnostics globalDate:off -- the speaking window ends at a wall-clock time the message carries.
import type { Bot, BotId, BotMoment, EntryPreview } from "@j3-bots/contracts";
import type { AvatarBearing } from "@j3-bots/design-tokens";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { type AvatarLook, avatarLook, speakingUntil } from "../presentation/avatar.ts";
import {
  bearingOf,
  localHour,
  MOMENT_FRESH,
  type MomentPoke,
  momentToPlay,
} from "../presentation/personality.ts";

/** How long the connection may be gone before the bots show asleep, in ms: a reconnect within it shows nothing. */
const ASLEEP_AFTER = 3000;

/**
 * Whether the bots show asleep: once this client has been disconnected for a
 * few seconds, since what it last heard of them may no longer be true.
 */
export function useAsleep(connected: boolean): boolean {
  const [asleep, setAsleep] = useState(false);
  // A connection back wakes them at once, in the render that sees it.
  const [seen, setSeen] = useState(connected);
  if (seen !== connected) {
    setSeen(connected);
    if (connected) setAsleep(false);
  }
  useEffect(() => {
    if (connected) return;
    const timer = setTimeout(() => setAsleep(true), ASLEEP_AFTER);
    return () => clearTimeout(timer);
  }, [connected]);
  return asleep;
}

/** Whether `until`, an epoch ms or null, is still ahead, turning false when it passes. */
function useUntil(until: number | null): boolean {
  const subscribe = useCallback(
    (passed: () => void) => {
      if (until === null) return () => {};
      const timer = setTimeout(passed, Math.max(0, until - Date.now()));
      return () => clearTimeout(timer);
    },
    [until],
  );
  const ahead = () => until !== null && Date.now() < until;
  return useSyncExternalStore(subscribe, ahead, ahead);
}

/**
 * What `bot`'s avatar shows now: its own state, whether it said something the
 * operator has not read, whether its last message is still arriving, and
 * whether this client can see the server at all (`useAsleep`).
 */
export function useAvatarLook(
  bot: Pick<Bot, "id" | "state">,
  options: {
    readonly unread: boolean;
    readonly lastEntry: EntryPreview | null;
    readonly offline: boolean;
  },
): AvatarLook {
  const speaking = useUntil(speakingUntil(options.lastEntry, bot.id));
  return avatarLook(bot.state, { unread: options.unread, speaking, offline: options.offline });
}

/** How often a mood's strength and the hour are read again, in ms: a mood changes over minutes. */
const BEARING_TICK = 30_000;

/** The time every avatar's bearing is read at, epoch ms, moved on together each tick. */
let bearingNow = Date.now();
const bearingListeners = new Set<() => void>();
let bearingTimer: ReturnType<typeof setInterval> | null = null;

const subscribeBearing = (changed: () => void) => {
  if (bearingTimer === null) {
    bearingNow = Date.now();
    bearingTimer = setInterval(() => {
      bearingNow = Date.now();
      for (const listener of bearingListeners) listener();
    }, BEARING_TICK);
  }
  bearingListeners.add(changed);
  return () => {
    bearingListeners.delete(changed);
    if (bearingListeners.size === 0 && bearingTimer !== null) {
      clearInterval(bearingTimer);
      bearingTimer = null;
    }
  };
};

const readBearingNow = () => bearingNow;

/**
 * How `bot` carries itself now (`bearingOf`): its temperament, its mood,
 * the kind of work it is on and the operator's hour, read again as time
 * passes.
 */
export function useAvatarBearing(
  bot: Pick<Bot, "state" | "moment" | "temperament">,
): AvatarBearing {
  const now = useSyncExternalStore(subscribeBearing, readBearingNow, readBearingNow);
  const { state, moment, temperament } = bot;
  return useMemo(
    () => bearingOf({ state, moment, temperament }, now, localHour(new Date(now))),
    [state, moment, temperament, now],
  );
}

/**
 * The moments every avatar has played, by bot and moment, with when the first
 * one did: avatars of one bot that show together play it together, and one
 * that shows later lets it pass.
 */
const played = new Map<string, number>();

/** How long after the first avatar plays a moment another may join it, in ms. */
const PLAYED_TOGETHER = 1500;

/**
 * Plays the moment `moment` marks (`momentToPlay`) once, with `play`, as the
 * bot's avatar first hears of it. Null `play` plays nothing: an avatar too
 * small to show one.
 */
export function useMomentPlay(
  botId: BotId,
  moment: BotMoment | null,
  play: ((poke: MomentPoke) => void) | null,
): void {
  const seen = useRef<string | null>(null);
  useEffect(() => {
    if (play === null) return;
    const now = Date.now();
    const due = momentToPlay(moment, now);
    if (due === null) return;
    const key = `${botId}:${due.key}`;
    if (seen.current === key) return;
    seen.current = key;
    const first = played.get(key);
    if (first !== undefined && now - first > PLAYED_TOGETHER) return;
    if (first === undefined) {
      for (const [old, at] of played) if (now - at > MOMENT_FRESH) played.delete(old);
      played.set(key, now);
    }
    play(due.poke);
  }, [botId, moment, play]);
}
