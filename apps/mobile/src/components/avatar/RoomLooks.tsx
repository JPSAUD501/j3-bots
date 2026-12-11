// SPDX-License-Identifier: AGPL-3.0-or-later
import { closeTeammates, memberStack } from "@j3-bots/client-runtime/presentation";
import { useRoomLooks } from "@j3-bots/client-runtime/react";
import type { BotId, Room } from "@j3-bots/contracts";
import { glanceToward } from "@j3-bots/design-tokens";
import { useMemo } from "react";
import { View } from "react-native";
import { useBots, useRooms } from "../../presentation.tsx";
import { Text } from "../../text.tsx";
import { type AvatarGround, AvatarStack, roomAvatarMembers, stackStep } from "./BotAvatar.tsx";
import { LiveBotAvatar } from "./mood.tsx";

const NOBODY: ReadonlyArray<BotId> = [];

/**
 * A room's members in its header, live: up to three, each over the one
 * before, then how many more ("+2"). They see each other (decision 0189):
 * while the room works, each looks at the member answering, and nods to it as
 * it finishes; as the header shows, members that share other rooms wave to
 * each other. Hidden from screen readers: the name beside it says who.
 */
export function RoomMemberStack({
  room,
  size,
  ground = "background",
}: {
  readonly room: Room;
  readonly size: number;
  readonly ground?: AvatarGround;
}) {
  const bots = useBots();
  const rooms = useRooms();
  const { shown, more } = useMemo(
    () => memberStack(room.members.filter((id) => bots.has(id))),
    [room.members, bots],
  );
  const answering = room.status === "active" ? room.answering : NOBODY;
  const close = useMemo(
    () => closeTeammates([...rooms.values()].filter((one) => one.status === "active")),
    [rooms],
  );
  const { looks, gesture } = useRoomLooks(shown, answering, close);
  const overlap = size - Math.round(size * stackStep);
  const step = size - overlap;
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
  // A room whose members the app does not know yet draws them as the still stack does.
  if (shown.length === 0) {
    return <AvatarStack size={size} ground={ground} members={roomAvatarMembers(room, bots)} />;
  }
  return (
    <View
      className="flex-row items-center"
      style={{ height: size }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {shown.flatMap((botId, index) => {
        const bot = bots.get(botId);
        return bot === undefined
          ? []
          : [
              <View key={botId} style={{ marginStart: index === 0 ? 0 : -overlap }}>
                <LiveBotAvatar
                  bot={bot}
                  size={size}
                  ground={ground}
                  cutout={index > 0}
                  glance={glances.get(botId) ?? null}
                  gesture={gesture}
                />
              </View>,
            ];
      })}
      {more > 0 && (
        <View
          className="ms-0.5 items-center justify-center rounded-pill bg-muted px-1"
          style={{ height: size, minWidth: size }}
        >
          <Text className="text-2xs font-medium text-muted-foreground">+{more}</Text>
        </View>
      )}
    </View>
  );
}
