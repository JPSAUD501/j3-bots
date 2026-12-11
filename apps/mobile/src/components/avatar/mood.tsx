// SPDX-License-Identifier: AGPL-3.0-or-later
import { localDay, type MomentPoke } from "@j3-bots/client-runtime/presentation";
import {
  markAppOpened,
  type RoomGesture,
  useAsleep,
  useAvatarBearing,
  useAvatarLook,
  useConnection,
  useDawn,
  useMomentPlay,
} from "@j3-bots/client-runtime/react";
import type { CardStatus } from "@j3-bots/client-runtime/wording";
import type { Bot, EntryPreview } from "@j3-bots/contracts";
import { Storage } from "expo-sqlite/kv-store";
import {
  type ReactNode,
  type Ref,
  useCallback,
  useContext,
  useEffect,
  useImperativeHandle,
  useRef,
} from "react";
import {
  type AvatarEntrance,
  type AvatarGround,
  type AvatarHandle,
  AvatarsAsleep,
  BotAvatar,
} from "./BotAvatar.tsx";
import { AvatarMarks } from "./AvatarMarks.tsx";

/** Whether the app has lost sight of the server long enough that what it shows may be out of date. */
export const useOffline = (): boolean => useContext(AvatarsAsleep);

/** Where the phone keeps the day the app last opened on, in the operator's own zone. */
const OPENED_DAY_KEY = "avatar.openedDay";

let dayMarked = false;

/**
 * Tells the avatars, once a launch, whether this is the operator's first open
 * of the app today (`markAppOpened`). A phone that has never opened it, or
 * keeps nothing, has no day before to tell it from: its bots do not stretch.
 */
function markOpenedDay(): void {
  if (dayMarked) return;
  dayMarked = true;
  const today = localDay(new Date());
  try {
    const last = Storage.getItemSync(OPENED_DAY_KEY);
    Storage.setItemSync(OPENED_DAY_KEY, today);
    markAppOpened(last !== null && last !== today);
  } catch {
    // Storage refused: the bots do not stretch.
  }
}

/** From this size, in px, an avatar marks a moment and stretches at dawn: a smaller one stays quiet (decision 0052). */
const MOMENT_SIZE = 44;

/**
 * Tells the avatars below it whether the app can see the server
 * (`useAsleep`). In the background nothing is on screen, so that counts as
 * connected: the app connects again on its return.
 */
export function AvatarConnection({ children }: { readonly children: ReactNode }) {
  useEffect(markOpenedDay, []);
  const connection = useConnection()._tag;
  const connected = connection === "connected" || connection === "background";
  return <AvatarsAsleep value={useAsleep(connected)}>{children}</AvatarsAsleep>;
}

/**
 * A bot's avatar as it is now: its state, what is unread and what is
 * arriving, live. Where the bot is named by its avatar (a roster row, a
 * pinned bot, the conversation header, the details) `markPrimary` adds the
 * primary bot's mark; small inline avatars go without. `status` adds the
 * status dot, in the other lower corner, where a face stands for the bot
 * without the line of what it does, as its card's.
 */
export function LiveBotAvatar({
  bot,
  unread = false,
  lastEntry = null,
  size,
  ground,
  label,
  markPrimary = false,
  status = null,
  entrance = false,
  glance = null,
  gesture = null,
  cutout = false,
  ref,
}: {
  readonly bot: Bot;
  readonly unread?: boolean;
  readonly lastEntry?: EntryPreview | null;
  readonly size: number;
  readonly ground?: AvatarGround;
  readonly label?: string;
  readonly markPrimary?: boolean;
  readonly status?: CardStatus | null;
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
  const offline = useContext(AvatarsAsleep);
  const look = useAvatarLook(bot, { unread, lastEntry, offline });
  const bearing = useAvatarBearing(bot);
  const face = useRef<AvatarHandle>(null);
  useImperativeHandle(
    ref,
    () => ({
      poke: (poke) => face.current?.poke(poke),
      change: (change) => face.current?.change(change),
    }),
    [],
  );

  const shows = size >= MOMENT_SIZE;
  const playMoment = useCallback((poke: MomentPoke) => face.current?.poke(poke), []);
  useMomentPlay(bot.id, bot.moment, shows ? playMoment : null);
  const stretch = useCallback(() => face.current?.poke("dawn"), []);
  useDawn(shows ? stretch : null);

  const made = gesture?.toward.has(bot.id) === true ? gesture : null;
  useEffect(() => {
    if (made !== null) face.current?.poke(made.poke);
  }, [made]);

  const avatar = (
    <BotAvatar
      ref={face}
      avatar={bot.profile.avatar}
      seed={bot.id}
      state={look.state}
      stalled={look.stalled}
      bearing={bearing}
      glance={glance}
      size={size}
      entrance={entrance}
      cutout={cutout}
      {...(ground === undefined ? {} : { ground })}
      {...(label === undefined ? {} : { label })}
    />
  );
  return (
    <AvatarMarks size={size} ground={ground} primary={markPrimary && bot.primary} status={status}>
      {avatar}
    </AvatarMarks>
  );
}
