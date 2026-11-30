// SPDX-License-Identifier: AGPL-3.0-or-later
import type { RoomItem } from "@j3-bots/client-runtime/presentation";
import { useNavigation } from "@react-navigation/native";
import { Info, ListPlus, Pin, PinOff, Theater } from "lucide-react-native";
import { useI18n } from "../i18n.ts";
import type { Navigation } from "../navigation.tsx";
import { useRoomPlacing } from "../screens/placing.ts";
import { Menu, type MenuAnchor, type MenuEntry } from "./Menu.tsx";
import { moveEntries, type PinMoves } from "./pinMoves.ts";
import { PinnedTileView } from "./PinnedStrip.tsx";
import { RosterRow } from "./RosterRow.tsx";

/** A room the operator long-pressed, its row or its tile in the Pinned strip, and where that is on screen. */
export interface PressedRoom {
  readonly item: RoomItem;
  readonly from: "row" | "pinned";
  readonly anchor: MenuAnchor;
  /** Pressed in the Pinned strip, where it moves left or right. */
  readonly moves?: PinMoves;
}

/**
 * What the operator can do to a room from the roster, opened by a long press
 * on its row or its pinned tile: pin or unpin it, in the Pinned strip move it
 * left or right, move it behind the scenes, and open its details. A room behind the scenes, which a search
 * finds, offers Bring back to the list in place of Pin and Move behind the
 * scenes, as a bot there does.
 * `onLeave` hears of a row about to leave the list by the operator's hand,
 * before the server has it, so it can go smoothly.
 */
export function RoomMenu({
  pressed,
  onClose,
  onLeave,
}: {
  readonly pressed: PressedRoom | null;
  readonly onClose: () => void;
  readonly onLeave: (room: RoomItem) => void;
}) {
  const { t } = useI18n();
  const navigation = useNavigation<Navigation>();
  const placing = useRoomPlacing();
  if (pressed === null) {
    return <Menu anchor={null} onClose={onClose} label="" entries={[]} />;
  }
  const { item } = pressed;
  const { room } = item;
  const entries: ReadonlyArray<MenuEntry> = room.hidden
    ? [{ label: t("backstage.bringBack"), icon: ListPlus, onPress: () => placing.bringBack(room) }]
    : [
        room.pinned
          ? { label: t("roster.unpin"), icon: PinOff, onPress: () => placing.unpin(room) }
          : { label: t("roster.pin"), icon: Pin, onPress: () => placing.pin(room) },
        ...moveEntries(pressed.moves, t),
        {
          label: t("backstage.move"),
          icon: Theater,
          onPress: () => {
            onLeave(item);
            placing.moveBackstage(room);
          },
        },
      ];
  return (
    <Menu
      anchor={pressed.anchor}
      onClose={onClose}
      label={t("roster.menu", { name: room.name })}
      entries={[
        ...entries,
        {
          label: t("roster.openDetails"),
          icon: Info,
          onPress: () =>
            navigation.navigate("details", { item: { _tag: "room", roomId: room.id } }),
        },
      ]}
      edge="start"
      preview={
        pressed.from === "row" ? (
          <RosterRow item={item} height={pressed.anchor.height} selected lifted />
        ) : (
          <PinnedTileView tile={{ _tag: "room", item }} height={pressed.anchor.height} selected />
        )
      }
    />
  );
}
