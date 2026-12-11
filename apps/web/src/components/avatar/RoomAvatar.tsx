// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Avatar, Bot, BotId, Room } from "@j3-bots/contracts";
import { type RoomSlot, roomPicture, stage, teamMotion } from "@j3-bots/design-tokens";
import { type Ref, use, useLayoutEffect, useRef } from "react";
import { reducedMotion } from "../../lib/motion";
import { type AvatarEntrance, type AvatarHandle, AvatarsAsleep, BotAvatar } from "./BotAvatar";

export interface RoomAvatarMember {
  readonly id: string;
  readonly avatar: Avatar;
}

/** The room's members as its avatar draws them, leaving out any bot not known yet. */
export function roomAvatarMembers(
  room: Room,
  bots: ReadonlyMap<BotId, Bot>,
): ReadonlyArray<RoomAvatarMember> {
  return room.members.flatMap((id) => {
    const bot = bots.get(id);
    return bot ? [{ id: bot.id, avatar: bot.profile.avatar }] : [];
  });
}

/** A place in the picture, in px from its top left. */
interface Place {
  readonly x: number;
  readonly y: number;
  readonly size: number;
}

const placeOf = (slot: RoomSlot, size: number): Place => ({
  x: Math.round(slot.x * size),
  y: Math.round(slot.y * size),
  size: Math.round(slot.size * size),
});

/** The key the "+N" chip is drawn under, apart from any member's. */
const MORE = "+";

/**
 * A room's picture (`roomPicture`): two members overlapping, three in a
 * triangle, four in a grid, and past four three of them with "+N". Still,
 * or asleep with the bots while offline. When its members change, the faces
 * that stay travel to their new places and a face that joins grows into its
 * own, on `teamMotion.picture`; under reduced motion a new face fades in.
 *
 * - `entrance`: its members come in one after the other, and the room has
 *   landed once the last of them has.
 * - `split`: as it first shows, each face comes out of the picture's middle,
 *   as a formed room's do when its blob splits (`FormationPicture`).
 * - `awake`: its faces move as a bot's does, for as long as a greeting lasts;
 *   `faceRef` gives each one's handle.
 * - `hidden`: members whose faces are not drawn yet, flying into their
 *   places from a drag (`DragGhost`); each shows where it lands, as it is.
 */
export function RoomAvatar({
  members,
  size,
  entrance = false,
  split = false,
  awake = false,
  faceRef,
  hidden,
}: {
  readonly members: ReadonlyArray<RoomAvatarMember>;
  readonly size: number;
  readonly entrance?: boolean | AvatarEntrance;
  readonly split?: boolean;
  readonly awake?: boolean;
  readonly faceRef?: (id: string) => Ref<AvatarHandle>;
  readonly hidden?: ReadonlySet<string>;
}) {
  const picture = roomPicture(members.length);
  const shown = members.slice(0, picture.faces.length);
  const places = new Map(
    shown.flatMap((member, index) => {
      const slot = picture.faces[index];
      return slot === undefined ? [] : [[member.id, placeOf(slot, size)] as const];
    }),
  );
  if (picture.more !== null) places.set(MORE, placeOf(picture.more.slot, size));
  const at = entrance === false ? null : entrance === true ? { delay: 0 } : entrance;
  const memberEntrance = (index: number): false | AvatarEntrance =>
    at === null
      ? false
      : {
          delay: at.delay + index * stage.stagger,
          ...(index === shown.length - 1 && at.onLanded !== undefined
            ? { onLanded: at.onLanded }
            : {}),
        };
  const state = use(AvatarsAsleep) ? "offline" : "idle";

  const box = useRef<HTMLSpanElement>(null);
  const was = useRef<{ readonly key: string; readonly places: ReadonlyMap<string, Place> } | null>(
    null,
  );
  const layoutKey = [...places].map(([key, p]) => `${key}@${p.x},${p.y},${p.size}`).join(" ");
  // The faces as they were drawn travel to where they are now: transforms alone.
  useLayoutEffect(() => {
    const element = box.current;
    if (element === null || was.current?.key === layoutKey) return;
    const before = was.current?.places ?? null;
    const now = new Map(
      [...element.querySelectorAll<HTMLElement>("[data-room-place]")].flatMap((face) => {
        const key = face.dataset.roomPlace;
        const place = key === undefined ? undefined : places.get(key);
        return key === undefined || place === undefined ? [] : [[key, { face, place }] as const];
      }),
    );
    was.current = {
      key: layoutKey,
      places: new Map([...now].map(([key, { place }]) => [key, place])),
    };
    const still = reducedMotion();
    const { spring, enter } = teamMotion.picture;
    let order = 0;
    for (const [key, { face, place }] of now) {
      const from = before?.get(key);
      if (from === undefined && before === null && !split) continue;
      // A face on its way here lands in its place itself.
      if (hidden?.has(key) === true) continue;
      if (
        from !== undefined &&
        from.x === place.x &&
        from.y === place.y &&
        from.size === place.size
      ) {
        continue;
      }
      if (still) {
        if (from === undefined) {
          face.animate([{ opacity: 0 }, { opacity: 1 }], { duration: spring.duration / 2 });
        }
        continue;
      }
      // A face that stays goes on from where it was; one new to the picture grows in
      // where it lands, or, as the picture splits, comes out of its middle.
      const start =
        from !== undefined
          ? `translate(${from.x - place.x}px, ${from.y - place.y}px) scale(${from.size / place.size})`
          : before === null
            ? `translate(${size / 2 - place.x - place.size / 2}px, ${size / 2 - place.y - place.size / 2}px) scale(${enter})`
            : `translate(${(place.size * (1 - enter)) / 2}px, ${(place.size * (1 - enter)) / 2}px) scale(${enter})`;
      face.animate(
        [
          { transform: start, opacity: from === undefined ? 0 : 1 },
          { transform: "none", opacity: 1 },
        ],
        {
          duration: spring.duration,
          easing: spring.easing,
          delay: from === undefined && before === null ? order++ * 40 : 0,
          fill: "backwards",
        },
      );
    }
  });

  return (
    <span
      ref={box}
      data-room-picture=""
      className="relative inline-block shrink-0"
      style={{ width: size, height: size }}
      aria-hidden
    >
      {shown.map((member, index) => {
        const place = places.get(member.id);
        if (place === undefined) return null;
        return (
          <span
            key={member.id}
            data-room-place={member.id}
            className="absolute origin-top-left"
            style={{
              left: place.x,
              top: place.y,
              ...(hidden?.has(member.id) === true ? { opacity: 0 } : {}),
            }}
          >
            <BotAvatar
              avatar={member.avatar}
              seed={member.id}
              state={state}
              size={place.size}
              still={!awake}
              cutout={picture.faces[index]?.cutout ?? false}
              entrance={memberEntrance(index)}
              {...(faceRef === undefined ? {} : { ref: faceRef(member.id) })}
            />
          </span>
        );
      })}
      {picture.more !== null && (
        <MoreChip
          count={picture.more.count}
          place={places.get(MORE) ?? placeOf(picture.more.slot, size)}
        />
      )}
    </span>
  );
}

/** The members a room's picture leaves out, as "+N" in its last place. */
function MoreChip({ count, place }: { readonly count: number; readonly place: Place }) {
  return (
    <span
      data-room-place={MORE}
      className="absolute flex origin-top-left items-center justify-center rounded-pill bg-muted font-medium text-muted-foreground tabular-nums"
      style={{
        left: place.x,
        top: place.y,
        width: place.size,
        height: place.size,
        fontSize: Math.max(7, Math.round(place.size * 0.46)),
        lineHeight: 1,
      }}
    >
      +{count}
    </span>
  );
}
