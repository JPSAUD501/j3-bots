// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BotId, PairBotIds, Room } from "@j3-bots/contracts";
import { closeTeammates, memberStack } from "@j3-bots/client-runtime/presentation";
import { type RoomGesture, useRoomLooks } from "@j3-bots/client-runtime/react";
import { pairOrder } from "@j3-bots/client-runtime/wording";
import { glanceToward, roomPicture } from "@j3-bots/design-tokens";
import { useMemo } from "react";
import { useBot, usePresentation, useRooms } from "../../app/context";
import { CardFace } from "../BotCard";
import { cn } from "../../lib/cn";
import { FaceOf } from "./FaceOf";
import { LiveBotAvatar } from "./mood";

/**
 * A teammate conversation's picture: its two bots overlapping, as a room's is
 * drawn, in the order its title names them. Each face opens its bot's card.
 */
export function PairAvatar({ botIds, size }: { botIds: PairBotIds; size: number }) {
  const [back, front] = pairOrder(botIds, usePresentation());
  // Drawn as a room of two is.
  const part = Math.round(size * (roomPicture(2).faces[0]?.size ?? 1));
  return (
    <span
      className="relative inline-block shrink-0"
      style={{ width: size, height: size }}
      aria-hidden
    >
      <CardFace botId={back} className="absolute top-0 left-0 flex">
        <FaceOf botId={back} size={part} />
      </CardFace>
      <CardFace botId={front} className="absolute right-0 bottom-0 flex">
        <FaceOf botId={front} size={part} cutout />
      </CardFace>
    </span>
  );
}

/** How far each face in a `MemberStack` overlaps the one before, in px (`-ms-2.5`). */
const STACK_OVERLAP = 10;

const NOBODY: ReadonlyArray<BotId> = [];

/**
 * A room's members in its header: the first three overlapping in a row, then
 * how many more there are ("+2"). The header's name and line say who they are.
 * They see each other (decision 0189): while the room works, each looks at
 * the member answering, and nods to it as it finishes; as the header shows,
 * members that share other rooms wave to each other.
 */
export function MemberStack({ room, size }: { room: Room; size: number }) {
  const { shown, more } = useMemo(() => memberStack(room.members), [room.members]);
  const answering = room.status === "active" ? room.answering : NOBODY;
  const rooms = useRooms();
  const close = useMemo(
    () => closeTeammates([...rooms.values()].filter((one) => one.status === "active")),
    [rooms],
  );
  const { looks, gesture } = useRoomLooks(shown, answering, close);
  const step = size - STACK_OVERLAP;
  const glances = useMemo(
    () =>
      new Map(
        shown.flatMap((botId, index) => {
          const other = looks.get(botId);
          const at = other === undefined ? -1 : shown.indexOf(other);
          return at < 0
            ? []
            : [[botId, glanceToward({ x: index * step, y: 0 }, { x: at * step, y: 0 }, size)]];
        }),
      ),
    [shown, looks, step, size],
  );
  return (
    <span aria-hidden className="flex shrink-0 items-center">
      {shown.map((botId, index) => (
        <span key={botId} className={cn("flex", index > 0 && "-ms-2.5")}>
          <MemberFace
            botId={botId}
            size={size}
            cutout={index > 0}
            glance={glances.get(botId) ?? null}
            gesture={gesture}
          />
        </span>
      ))}
      {more > 0 && (
        <span
          className="-ms-1.5 flex items-center justify-center rounded-pill bg-muted-strong px-1.5 text-2xs font-medium text-muted-foreground tabular-nums ring-2 ring-[var(--avatar-cutout,var(--background))]"
          style={{ height: size, minWidth: size }}
        >
          +{more}
        </span>
      )}
    </span>
  );
}

/** A member of a `MemberStack`, live: a bot deleted since is drawn as `FaceOf` draws it. */
function MemberFace({
  botId,
  size,
  cutout,
  glance,
  gesture,
}: {
  readonly botId: BotId;
  readonly size: number;
  readonly cutout: boolean;
  readonly glance: { readonly x: number; readonly y: number } | null;
  readonly gesture: RoomGesture | null;
}) {
  const bot = useBot(botId);
  if (bot === null) return <FaceOf botId={botId} size={size} cutout={cutout} />;
  return <LiveBotAvatar bot={bot} size={size} cutout={cutout} glance={glance} gesture={gesture} />;
}
