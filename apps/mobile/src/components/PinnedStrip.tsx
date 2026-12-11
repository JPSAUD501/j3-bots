// SPDX-License-Identifier: AGPL-3.0-or-later
import { needsOperator } from "@j3-bots/client-runtime";
import {
  type BotItem,
  type PinnedTile,
  pinKeyOf,
  type RoomItem,
  rosterKeyOf,
  rosterKeyText,
} from "@j3-bots/client-runtime/presentation";
import { rosterLine } from "@j3-bots/client-runtime/wording";
import { type BotAppSummary, pinKeyText } from "@j3-bots/contracts";
import { motion, reanimatedSpring, springs } from "@j3-bots/design-tokens";
import { type ComponentRef, type Ref, useRef, useState } from "react";
import { type GestureResponderEvent, View } from "react-native";
import Animated, {
  LayoutAnimationConfig,
  LinearTransition,
  ZoomIn,
  ZoomOut,
} from "react-native-reanimated";
import { useI18n } from "../i18n.ts";
import { feelLongPress } from "../platform/haptics.ts";
import { AppTile } from "../apps/parts.tsx";
import { useBots, usePresentation } from "../presentation.tsx";
import { PressScale } from "../press.tsx";
import { PIN_AVATAR, PIN_BAND } from "../screens/rosterEntries.ts";
import { Text } from "../text.tsx";
import { type AvatarHandle, RoomAvatar, roomAvatarMembers } from "./avatar/BotAvatar.tsx";
import { LiveBotAvatar } from "./avatar/mood.tsx";
import type { MenuAnchor } from "./Menu.tsx";
import { DropPlace, useArrivingFaces } from "./teamDrag/TeamDrag.tsx";

const pop = reanimatedSpring(springs.pop);
const slide = reanimatedSpring(springs.slide);

/** A tile pinned now pops in; one unpinned shrinks away; the others make room on `slide`. */
const arriving = ZoomIn.springify()
  .mass(pop.mass)
  .stiffness(pop.stiffness)
  .damping(pop.damping)
  .withInitialValues({ transform: [{ scale: 0.6 }] });
const leaving = ZoomOut.duration(motion.state);
const making = LinearTransition.springify()
  .mass(slide.mass)
  .stiffness(slide.stiffness)
  .damping(slide.damping);

/**
 * The Pinned strip: the bots, rooms and apps the person keeps at hand, in
 * the order they gave it, as large tiles with their names under them in a
 * band at the top of the roster, `columns` to a line and centred when fewer.
 * A bot or room opens its conversation, an app its own screen; a long press
 * opens its menu, where it moves left or right. Unread and what a bot needs
 * show in its avatar, as in a row, and its name turns semibold while it
 * needs the operator. Nothing moves when the band first appears; then a
 * tile pinned pops in, one unpinned shrinks away, and the others make room.
 */
export function PinnedStrip({
  tiles,
  columns,
  width,
  height,
  cell,
  selectedKey,
  onOpen,
  onMenu,
}: {
  readonly tiles: ReadonlyArray<PinnedTile>;
  readonly columns: number;
  /** The list's width, which the columns share. */
  readonly width: number;
  /** The band's height, as the list counts it (`pinnedHeight`). */
  readonly height: number;
  /** Each tile's height in it (`RosterSizes`). */
  readonly cell: number;
  /** The bot or room whose conversation is open beside the roster, by roster key. */
  readonly selectedKey: string | null;
  readonly onOpen: (tile: PinnedTile) => void;
  readonly onMenu: (tile: PinnedTile, anchor: MenuAnchor) => void;
}) {
  const { t } = useI18n();
  const cellWidth = (width - 2 * PIN_BAND.inset) / columns;
  return (
    <View
      accessibilityRole="list"
      {...(tiles.length === 0 ? {} : { accessibilityLabel: t("roster.pinned") })}
      className="flex-row flex-wrap justify-center overflow-visible"
      style={{
        height,
        paddingTop: tiles.length === 0 ? 0 : PIN_BAND.top,
        paddingHorizontal: PIN_BAND.inset,
        rowGap: PIN_BAND.rowGap,
      }}
    >
      <LayoutAnimationConfig skipEntering skipExiting>
        {tiles.map((tile) => {
          const key = pinKeyText(pinKeyOf(tile));
          return (
            <Animated.View
              key={key}
              entering={arriving}
              exiting={leaving}
              layout={making}
              style={{ width: cellWidth, height: cell }}
            >
              <PinnedPlace
                tile={tile}
                tileKey={key}
                height={cell}
                selected={selectedKey === key}
                onOpen={() => onOpen(tile)}
                onMenu={(anchor) => onMenu(tile, anchor)}
              />
            </Animated.View>
          );
        })}
      </LayoutAnimationConfig>
    </View>
  );
}

/** One tile of the strip, drawn as what it is. */
/**
 * A tile in the strip as a place to put a held bot, and a bot's tile as one
 * to pick it up from (`TeamDrag`). An app's tile is neither.
 */
function PinnedPlace({
  tile,
  tileKey,
  ...rest
}: {
  readonly tile: PinnedTile;
  readonly tileKey: string;
  readonly height: number;
  readonly selected: boolean;
  readonly onOpen: () => void;
  readonly onMenu: (anchor: MenuAnchor) => void;
}) {
  const avatar = useRef<AvatarHandle>(null);
  switch (tile._tag) {
    case "bot":
      return (
        <DropPlace
          dropKey={tileKey}
          item={rosterKeyOf(tile.item)}
          shape="tile"
          bot={tile.item.bot}
          avatar={avatar}
        >
          {(onHold) => (
            <PinnedBot
              item={tile.item}
              avatarRef={avatar}
              {...rest}
              {...(onHold === undefined ? {} : { onHold })}
            />
          )}
        </DropPlace>
      );
    case "room":
      return (
        <DropPlace dropKey={tileKey} item={rosterKeyOf(tile.item)} shape="tile" bot={null}>
          {() => <PinnedRoom item={tile.item} {...rest} />}
        </DropPlace>
      );
    case "app":
      return <PinnedApp app={tile.app} {...rest} />;
  }
}

export function PinnedTileView({
  tile,
  ...rest
}: {
  readonly tile: PinnedTile;
  readonly height: number;
  readonly selected: boolean;
  readonly onOpen?: () => void;
  readonly onMenu?: (anchor: MenuAnchor) => void;
}) {
  switch (tile._tag) {
    case "bot":
      return <PinnedBot item={tile.item} {...rest} />;
    case "room":
      return <PinnedRoom item={tile.item} {...rest} />;
    case "app":
      return <PinnedApp app={tile.app} {...rest} />;
  }
}

/** What a tile is pressed with: open on a press, the menu on a long press, from where the tile is. */
function useTilePress(
  onOpen: (() => void) | undefined,
  onMenu: ((anchor: MenuAnchor) => void) | undefined,
  onHold?: (x: number, y: number) => void,
) {
  const cell = useRef<ComponentRef<typeof View>>(null);
  // An avatar's light keeps its ring in the color under it, which turns muted while pressed.
  const [pressed, setPressed] = useState(false);
  return {
    pressed,
    props: {
      ref: cell,
      onPress: onOpen,
      onPressIn: () => setPressed(true),
      onPressOut: () => setPressed(false),
      ...(onMenu === undefined
        ? {}
        : {
            onLongPress: ({ nativeEvent: { pageX, pageY } }: GestureResponderEvent) => {
              feelLongPress();
              onHold?.(pageX, pageY);
              cell.current?.measureInWindow((x, y, width, height) =>
                onMenu({ x, y, width, height }),
              );
            },
          }),
    },
  };
}

/** One pinned bot: its avatar, large, and its name. */
export function PinnedBot({
  item,
  height,
  selected,
  onOpen,
  onMenu,
  onHold,
  avatarRef,
}: {
  readonly item: BotItem;
  readonly height: number;
  readonly selected: boolean;
  readonly onOpen?: () => void;
  readonly onMenu?: (anchor: MenuAnchor) => void;
  /** A long press that opens the menu also holds the bot (`TeamDrag`). */
  readonly onHold?: (x: number, y: number) => void;
  /** Its face, which looks at a bot held over it. */
  readonly avatarRef?: Ref<AvatarHandle>;
}) {
  const ctx = usePresentation();
  const { t } = ctx.i18n;
  const { bot } = item;
  const line = rosterLine(item, ctx);
  const needs = needsOperator(item);
  const { pressed, props } = useTilePress(onOpen, onMenu, onHold);
  return (
    <PressScale
      {...props}
      depth="control"
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={[
        bot.profile.name,
        bot.primary ? t("roster.primary") : null,
        // The tile has room for the name alone; its title is still heard.
        bot.profile.title === "" ? null : bot.profile.title,
        line.text,
        item.unread ? t("roster.unread") : null,
      ]
        .filter((part) => part !== null)
        .join(", ")}
      className={`items-center gap-2 rounded-lg px-1 active:bg-muted ${selected ? "bg-muted" : ""}`}
      style={{ height }}
    >
      <LiveBotAvatar
        bot={bot}
        unread={item.unread}
        lastEntry={item.lastEntry}
        size={PIN_AVATAR}
        ground={selected || pressed ? "muted" : "background"}
        markPrimary
        {...(avatarRef === undefined ? {} : { ref: avatarRef })}
      />
      <Text
        numberOfLines={1}
        className={`max-w-full text-sm text-foreground ${needs ? "font-semibold" : "font-medium"}`}
      >
        {bot.profile.name}
      </Text>
    </PressScale>
  );
}

/** A pinned room: its members' faces, its name under them, and a dot while something is unread. */
function PinnedRoom({
  item,
  height,
  selected,
  onOpen,
  onMenu,
}: {
  readonly item: RoomItem;
  readonly height: number;
  readonly selected: boolean;
  readonly onOpen?: () => void;
  readonly onMenu?: (anchor: MenuAnchor) => void;
}) {
  const { t } = useI18n();
  const bots = useBots();
  const { room } = item;
  const { pressed, props } = useTilePress(onOpen, onMenu);
  const arriving = useArrivingFaces(rosterKeyText(rosterKeyOf(item)));
  return (
    <PressScale
      {...props}
      depth="control"
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={[room.name, item.unread ? t("roster.unread") : null]
        .filter((part) => part !== null)
        .join(", ")}
      className={`items-center gap-2 rounded-lg px-1 active:bg-muted ${selected ? "bg-muted" : ""}`}
      style={{ height }}
    >
      <RoomAvatar
        members={roomAvatarMembers(room, bots)}
        size={PIN_AVATAR}
        ground={selected || pressed ? "muted" : "background"}
        {...(arriving === undefined ? {} : { hidden: arriving })}
      />
      <View className="max-w-full flex-row items-center gap-1">
        <Text
          numberOfLines={1}
          className={`shrink text-sm text-foreground ${item.unread ? "font-semibold" : "font-medium"}`}
        >
          {room.name}
        </Text>
        {item.unread && <View className="size-1.5 rounded-pill bg-accent" />}
      </View>
    </PressScale>
  );
}

/** A pinned app: its mark in its maker's color with the maker's face on it, and its name. */
function PinnedApp({
  app,
  height,
  selected,
  onOpen,
  onMenu,
}: {
  readonly app: BotAppSummary;
  readonly height: number;
  readonly selected: boolean;
  readonly onOpen?: () => void;
  readonly onMenu?: (anchor: MenuAnchor) => void;
}) {
  const { props } = useTilePress(onOpen, onMenu);
  return (
    <PressScale
      {...props}
      depth="control"
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={app.name}
      className={`items-center gap-2 rounded-lg px-1 active:bg-muted ${selected ? "bg-muted" : ""}`}
      style={{ height }}
    >
      <View
        style={{ width: PIN_AVATAR, height: PIN_AVATAR }}
        className="items-center justify-center"
      >
        <AppTile app={app} size={APP_MARK} />
      </View>
      <Text numberOfLines={1} className="max-w-full text-sm font-medium text-foreground">
        {app.name}
      </Text>
    </PressScale>
  );
}

/** An app's mark in the strip, a little smaller than an avatar, which stands without a square. */
const APP_MARK = Math.round(PIN_AVATAR * 0.86);
