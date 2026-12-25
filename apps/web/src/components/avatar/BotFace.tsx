// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BotItem } from "@j3-bots/client-runtime/presentation";
import { cardStatus } from "@j3-bots/client-runtime/wording";
import type { Ref } from "react";
import { AvatarMarks } from "./AvatarMarks";
import type { AvatarHandle } from "./BotAvatar";
import { LiveBotAvatar } from "./mood";

/** Something unread, on a face: at the upper corner of the `relative` element that holds it. */
export function UnreadDot() {
  return (
    <span
      aria-hidden
      className="absolute -end-0.5 -top-0.5 size-2.5 rounded-pill bg-accent ring-2 ring-(--avatar-cutout)"
    />
  );
}

/**
 * A bot standing for itself by its face alone, with no line beside it: its
 * status and what is unread, in dots on the face. What holds it is `relative`
 * and says the same in words. A small face among others has room for `oneMark`
 * of these: what waits for the person first, then what is unread, then work,
 * and never the primary bot's star, which is no state. `bare`, it has none:
 * what it stands in says it all.
 */
export function BotFace({
  item,
  size,
  oneMark = false,
  bare = false,
  cutout = false,
  ref,
}: {
  readonly item: BotItem;
  readonly size: number;
  readonly oneMark?: boolean;
  readonly bare?: boolean;
  /** Stands clear of what it is on (`BotAvatar`). */
  readonly cutout?: boolean;
  readonly ref?: Ref<AvatarHandle>;
}) {
  const { bot, unread, lastEntry } = item;
  // A free bot needs no dot: its face at rest says so.
  const state = cardStatus(bot);
  const waits = state !== "free" && state !== "working";
  // An idle bot's face already says it with its own light, as its row does.
  const dot = !bare && unread && bot.state._tag !== "idle" && !(oneMark && waits);
  const status = bare || state === "free" || (oneMark && dot) ? null : state;
  return (
    <>
      <AvatarMarks primary={bot.primary && !oneMark && !bare} status={status} size={size}>
        <LiveBotAvatar
          bot={bot}
          unread={unread}
          lastEntry={lastEntry}
          size={size}
          cutout={cutout}
          {...(ref === undefined ? {} : { ref })}
        />
      </AvatarMarks>
      {dot && <UnreadDot />}
    </>
  );
}
