// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Bot, EntryPreview } from "@j3-bots/contracts";
import { localDay, type MomentPoke } from "@j3-bots/client-runtime/presentation";
import {
  markAppOpened,
  type RoomGesture,
  useAsleep,
  useAvatarBearing,
  useAvatarLook,
  useDawn,
  useMomentPlay,
} from "@j3-bots/client-runtime/react";
import {
  type ReactNode,
  type Ref,
  use,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
} from "react";
import { type AvatarEntrance, type AvatarHandle, AvatarsAsleep, BotAvatar } from "./BotAvatar";

/** Whether this client has lost sight of the server long enough that what it shows may be out of date. */
export const useOffline = (): boolean => use(AvatarsAsleep);

/** Where this browser keeps the day the app last opened on, in the operator's own zone. */
const OPENED_DAY_KEY = "j3:avatarOpenedDay";

let dayMarked = false;

/**
 * Tells the avatars, once a page load, whether this is the operator's first
 * open of the app today (`markAppOpened`). A browser that has never opened
 * it, or keeps nothing, has no day before to tell it from: its bots do not
 * stretch.
 */
function markOpenedDay(): void {
  if (dayMarked) return;
  dayMarked = true;
  const today = localDay(new Date());
  try {
    const last = window.localStorage.getItem(OPENED_DAY_KEY);
    window.localStorage.setItem(OPENED_DAY_KEY, today);
    markAppOpened(last !== null && last !== today);
  } catch {
    // Storage refused: the bots do not stretch.
  }
}

/** Tells the avatars below it whether this client can see the server (`useAsleep`). */
export function AvatarConnection({
  connected,
  children,
}: {
  readonly connected: boolean;
  readonly children: ReactNode;
}) {
  useEffect(markOpenedDay, []);
  return <AvatarsAsleep value={useAsleep(connected)}>{children}</AvatarsAsleep>;
}

/** From this size, in px, an avatar marks a moment and stretches at dawn: a smaller one stays quiet (decision 0052). */
const MOMENT_SIZE = 44;

/** A bot's avatar as it is now: its state, what is unread and what is arriving, live. */
export function LiveBotAvatar({
  bot,
  unread = false,
  lastEntry = null,
  size,
  label,
  entrance = false,
  glance = null,
  gesture = null,
  cutout = false,
  ref,
}: {
  readonly bot: Pick<Bot, "id" | "state" | "temperament" | "moment"> & {
    readonly profile: Pick<Bot["profile"], "avatar">;
  };
  readonly unread?: boolean;
  readonly lastEntry?: EntryPreview | null;
  readonly size: number;
  readonly label?: string;
  /** Comes in from above as it first shows (`BotAvatar`). */
  readonly entrance?: boolean | AvatarEntrance;
  /** Where a teammate it looks at is (`BotAvatar`). */
  readonly glance?: { readonly x: number; readonly y: number } | null;
  /** A nod or a wave to a teammate it makes, as a room's picture plays it (`useRoomLooks`). */
  readonly gesture?: RoomGesture | null;
  /** Stands clear of what it overlaps (`BotAvatar`). */
  readonly cutout?: boolean;
  readonly ref?: Ref<AvatarHandle>;
}) {
  const offline = use(AvatarsAsleep);
  const look = useAvatarLook(bot, { unread, lastEntry, offline });
  const bearing = useAvatarBearing(bot);
  const avatar = useRef<AvatarHandle>(null);
  useImperativeHandle(
    ref,
    () => ({
      poke: (poke) => avatar.current?.poke(poke),
      change: (change) => avatar.current?.change(change),
    }),
    [],
  );

  const shows = size >= MOMENT_SIZE;
  const playMoment = useCallback((poke: MomentPoke) => avatar.current?.poke(poke), []);
  useMomentPlay(bot.id, bot.moment, shows ? playMoment : null);
  const stretch = useCallback(() => avatar.current?.poke("dawn"), []);
  useDawn(shows ? stretch : null);

  const made = gesture?.toward.has(bot.id) === true ? gesture : null;
  useEffect(() => {
    if (made !== null) avatar.current?.poke(made.poke);
  }, [made]);

  return (
    <BotAvatar
      ref={avatar}
      avatar={bot.profile.avatar}
      seed={bot.id}
      state={look.state}
      stalled={look.stalled}
      bearing={bearing}
      glance={glance}
      size={size}
      entrance={entrance}
      cutout={cutout}
      {...(label === undefined ? {} : { label })}
    />
  );
}
