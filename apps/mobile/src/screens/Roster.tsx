// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  arrangeRoster,
  ARRIVAL_LENGTH,
  arrivalsSettled,
  betweenBots,
  filterPairs,
  filterRoster,
  movePin,
  noArrivals,
  orderRoster,
  pinKeyOf,
  type PinnedTile,
  type PinStrip,
  ROOM_MEMBERS,
  rosterArrivals,
  rosterKeyOf,
  rosterKeyText,
} from "@j3-bots/client-runtime/presentation";
import {
  useJ3Client,
  useMessageSearch,
  usePairs,
  useReadable,
} from "@j3-bots/client-runtime/react";
import type { EntryId, RosterItem, RosterItemKey, Section } from "@j3-bots/contracts";
import { avatarEnsemble, layout, stage } from "@j3-bots/design-tokens";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import {
  Bot,
  ChevronRight,
  FileInput,
  Pencil,
  Plus,
  Search,
  SearchX,
  Trash2,
  Users,
  X,
} from "lucide-react-native";
import { type ComponentRef, useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { FlatList, type FlatListProps, useWindowDimensions, View } from "react-native";
import { useSharedValue } from "react-native-reanimated";
import { Part } from "../Broke.tsx";
import { rosterDrawn } from "../reports/telling.ts";
import { displaySpacing, Text, TextInput } from "../text.tsx";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AvatarHold, AvatarRow, BotAvatar, rowsOnScreen } from "../components/avatar/BotAvatar.tsx";
import { Connecting, ConnectionLine } from "../components/ConnectionLine.tsx";
import { Icon } from "../components/Icon.tsx";
import { EmptyState } from "../components/States.tsx";
import { BotMenu, type PressedBot } from "../components/BotMenu.tsx";
import { PairMenu, type PressedPair } from "../components/PairMenu.tsx";
import { type PressedRoom, RoomMenu } from "../components/RoomMenu.tsx";
import { Menu, type MenuAnchor, type MenuEntry } from "../components/Menu.tsx";
import { AppsEntry } from "../components/AppsEntry.tsx";
import { PinnedAppMenu, type PressedApp } from "../components/PinnedAppMenu.tsx";
import type { PinMoves } from "../components/pinMoves.ts";
import { PinnedStrip } from "../components/PinnedStrip.tsx";
import { type Arriving, DropPlace, TeamDrag } from "../components/teamDrag/TeamDrag.tsx";
import {
  keptScroll,
  listScroll,
  ReorderCell,
  RowLift,
  RowMoves,
  rowLayout,
  useLeavingRows,
  useRowMotion,
} from "../components/Reorder.tsx";
import { MessageHits } from "../components/MessageHits.tsx";
import { PairRow } from "../components/PairRow.tsx";
import { RosterRow } from "../components/RosterRow.tsx";
import { useTitleLines } from "../components/titleLines.tsx";
import { BetweenHeader, SectionEmpty, SectionHeader } from "../components/SectionHeader.tsx";
import { SettingsEntry } from "../components/SettingsEntry.tsx";
import { BrowserButton } from "../browser/BrowserButton.tsx";
import { UpdateNotice } from "../update/UpdateNotice.tsx";
import { WhatsNewAfterUpdate, WhatsNewNotice } from "../update/WhatsNew.tsx";
import { ConversationView, Gone } from "../conversation/ConversationView.tsx";
import { useI18n } from "../i18n.ts";
import { Onboarding } from "../onboarding/Onboarding.tsx";
import { useSideBySide } from "../layout.ts";
import {
  asItWas,
  type Navigation,
  type Screens,
  useOpenConversation,
  useOpenMessage,
} from "../navigation.tsx";
import { pickTemplate } from "../template/opened.ts";
import { useBots } from "../presentation.tsx";
import { PressScale } from "../press.tsx";
import { useColor } from "../theme.ts";
import { useAppLinks } from "../appLinks.ts";
import { Button } from "../ui.tsx";
import { useTextLines } from "../lines.tsx";
import { toggleFolded, useFolded } from "./folded.ts";
import { useChangeFailed, useSectionActions } from "./placing.ts";
import { useRosterItem } from "./rosterItem.ts";
import { foundEntries, type RosterEntry, rosterEntries, rosterSizes } from "./rosterEntries.ts";

type Props = NativeStackScreenProps<Screens, "roster">;

/**
 * Every bot and room, in the roster's order; one opens its conversation. From
 * the tablet width up, the conversation `item` names sits beside the roster;
 * folded to a phone's width, it moves to its own screen, and what was open
 * over it stays open. The roster is under every other screen, so a tapped
 * notification, a widget and a Direct Share shortcut open what they name from here.
 */
export function RosterScreen({ navigation, route }: Props) {
  const client = useJ3Client();
  const roster = useReadable(client.roster);
  const noneYet = useReadable(client.rosterNoneYet);
  const sideBySide = useSideBySide();
  const openConversation = useOpenConversation();
  useAppLinks(openConversation, (botId, routineId) =>
    navigation.navigate("routineRuns", { botId, routineId }),
  );
  const selected = route.params?.item ?? null;
  // The first bot's conversation opens straight from the first run: the first run stays from the
  // press of Create until the conversation covers the roster, or opens beside it, so the roster
  // never shows in between.
  const [openingFirstBot, setOpeningFirstBot] = useState(false);
  const openedBeside =
    sideBySide &&
    selected !== null &&
    roster._tag === "ready" &&
    roster.value.some((item) => rosterKeyText(rosterKeyOf(item)) === rosterKeyText(selected));
  if (openingFirstBot && openedBeside) setOpeningFirstBot(false);
  useEffect(() => {
    if (!openingFirstBot) return;
    // Once the conversation pushed over it is in place, or the roster is shown again.
    const covered = navigation.addListener("transitionEnd", () => setOpeningFirstBot(false));
    const shown = navigation.addListener("focus", () => setOpeningFirstBot(false));
    return () => {
      covered();
      shown();
    };
  }, [openingFirstBot, navigation]);
  useEffect(() => {
    if (sideBySide || selected === null) return;
    // The conversation goes on its own screen, under what was open over it.
    const [roster, ...above] = navigation.getState().routes;
    if (roster === undefined) return;
    navigation.reset({
      index: above.length + 1,
      routes: [
        { key: roster.key, name: "roster" },
        { name: "conversation", params: { item: selected } },
        ...above.map(asItWas),
      ],
    });
  }, [sideBySide, selected, navigation]);
  // Before the first bot there is nothing to list or open: the first run takes the whole screen.
  if (noneYet || openingFirstBot) {
    return (
      <Onboarding
        onCreating={setOpeningFirstBot}
        onArrived={(botId) => openConversation({ _tag: "bot", botId }, true)}
      />
    );
  }
  if (!sideBySide) return <RosterList selected={null} />;
  const closePane = () => navigation.setParams({ item: undefined });
  return (
    <View className="flex-1 flex-row bg-background">
      <View className="border-e border-border" style={{ width: layout.rosterWidth }}>
        <Part>
          <RosterList selected={selected} />
        </Part>
      </View>
      <View className="flex-1">
        {selected === null ? (
          <NoSelection />
        ) : (
          <Part key={rosterKeyText(selected)} leave={closePane}>
            <Pane
              item={selected}
              onOpenDetails={() => navigation.navigate("details", { item: selected })}
              onClose={closePane}
              compose={route.params?.compose === true}
              onComposed={() => navigation.setParams({ compose: undefined })}
              at={route.params?.at}
              onShown={() => navigation.setParams({ at: undefined })}
            />
          </Part>
        )}
      </View>
    </View>
  );
}

/** A row counts as on screen, and its avatar moves, once any of it shows. */
const ON_SCREEN: FlatListProps<RosterEntry>["viewabilityConfig"] = {
  itemVisiblePercentThreshold: 1,
};

type Viewable = NonNullable<FlatListProps<RosterEntry>["onViewableItemsChanged"]>;

/** A section whose header the operator long-pressed, and where that header is. */
interface PressedSection {
  readonly section: Section;
  readonly count: number;
  readonly unread: boolean;
  readonly folded: boolean;
  readonly anchor: MenuAnchor;
}

/**
 * The roster's own header, with its search and New, and under it, under the
 * status bar, what the operator arranged: the pinned bots as a band of large
 * avatars, then the rows in no section, then each section, then the way
 * behind the scenes, to the bots and rooms there and the pairs of bots that
 * wrote each other. A search lists only what matches, those behind the scenes
 * too, as rows, then the pairs either of whose bots matches, then the
 * messages whose words match (`MessageHits`). A long press on a bot, a
 * room, a pair or a section's header opens its menu.
 */
/** Who is new to the roster and comes in with an entrance: not a room a bot was carried into, which arrives through its flight. */
const withoutCarried = (
  entering: ReadonlySet<string>,
  arriving: Arriving | null,
): ReadonlySet<string> => {
  if (arriving === null || !entering.has(arriving.key)) return entering;
  const rest = new Set(entering);
  rest.delete(arriving.key);
  return rest;
};

function RosterList({ selected }: { readonly selected: RosterItemKey | null }) {
  const { t } = useI18n();
  const client = useJ3Client();
  const roster = useReadable(client.roster);
  const sections = useReadable(client.sections);
  const pins = useReadable(client.pins);
  const appsSupported = useReadable(client.apps.supported);
  const library = useReadable(client.apps.library);
  const pairs = usePairs();
  const folded = useFolded();
  const sectionActions = useSectionActions();
  const changeFailed = useChangeFailed();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<Navigation>();
  const bots = useBots();
  const windowWidth = useWindowDimensions().width;
  const openConversation = useOpenConversation();
  const placeholder = useColor("accent-muted-foreground");
  const [query, setQuery] = useState("");
  // New's menu opens under its button, measured as it opens.
  const newButton = useRef<ComponentRef<typeof View>>(null);
  const [newAt, setNewAt] = useState<MenuAnchor | null>(null);
  const sideBySide = useSideBySide();
  const selectedText = selected === null ? null : rosterKeyText(selected);
  // Who is new to the roster and comes down into their row, until they are in.
  const [arrivals, setArrivals] = useState(noArrivals);
  const comings =
    roster._tag === "loading"
      ? arrivals
      : rosterArrivals(
          arrivals,
          roster.value.map((item) => rosterKeyText(rosterKeyOf(item))),
          stage.burst,
        );
  if (comings !== arrivals) setArrivals(comings);
  const { entering } = comings;
  useEffect(() => {
    if (entering.size === 0) return;
    const settled = setTimeout(() => setArrivals(arrivalsSettled), ARRIVAL_LENGTH);
    return () => clearTimeout(settled);
  }, [entering]);
  // The rows on screen, by key; the others' avatars hold still. Stable, as the list requires.
  const [onScreen] = useState(rowsOnScreen);
  const onViewable = useCallback<Viewable>(
    ({ viewableItems }) => onScreen.set(new Set(viewableItems.map((token) => token.key))),
    [onScreen],
  );
  // The avatars hold while the list scrolls, from the drag through its glide.
  const scrolling = useSharedValue(false);
  // How far the list is scrolled, which tells the row first in view, kept where it is as rows move.
  const [scroll] = useState(listScroll);
  // Scrolled by a bot held at the list's edge.
  const list = useRef<FlatList<RosterEntry>>(null);
  const searched = query.trim();
  const searching = searched !== "";
  const openMessage = useOpenMessage();
  const searchesMessages = useReadable(client.messageSearch);
  const messages = useMessageSearch(searchesMessages ? client.searchMessages : null, query);
  const foundNoMessage =
    messages.view._tag === "none" ||
    (messages.view._tag === "found" && messages.view.groups.length === 0);
  // Beside a conversation the roster is its column's width.
  const width = sideBySide ? layout.rosterWidth : windowWidth;
  // A search finds bots and rooms behind the scenes too, in the order the web lists what it finds.
  // Each entry is as tall as its text needs at the operator's font size, once the lines are read,
  // and a bot's row as tall as its title needs at the list's width.
  const lines = useTextLines();
  const sizes = lines === null ? null : rosterSizes(lines);
  const { titleLines, probe } = useTitleLines(
    roster._tag === "loading"
      ? []
      : roster.value.flatMap((item) =>
          item._tag === "bot" && item.bot.profile.title !== "" ? [item.bot.profile.title] : [],
        ),
    width,
    lines,
  );
  // The pairs come with the roster's bots, and wait for them; until they are read there are none.
  const allPairs = pairs._tag === "ready" ? pairs.value : [];
  // The Pinned strip in the person's order, with the apps once they load; null from an older server.
  const strip: PinStrip | null =
    pins === null
      ? null
      : {
          pins,
          apps: appsSupported && library._tag === "ready" ? library.value.apps : null,
        };
  const entries =
    roster._tag === "loading" || sizes === null
      ? null
      : searching
        ? foundEntries(
            orderRoster(filterRoster(roster.value, query)),
            filterPairs(allPairs, roster.value, query),
            sizes,
            titleLines,
          )
        : rosterEntries(
            arrangeRoster(orderRoster(roster.value), sections ?? [], strip),
            betweenBots(allPairs, roster.value),
            width,
            folded,
            sizes,
            titleLines,
          );
  const { motion, onTaken } = useRowMotion(
    entries === null ? null : { rows: entries, query: searched },
    scroll,
  );
  // The bot whose menu is open.
  const [pressed, setPressed] = useState<PressedBot | null>(null);
  const [pressedSection, setPressedSection] = useState<PressedSection | null>(null);
  const [pressedPair, setPressedPair] = useState<PressedPair | null>(null);
  const [pressedRoom, setPressedRoom] = useState<PressedRoom | null>(null);
  const [pressedApp, setPressedApp] = useState<PressedApp | null>(null);
  const { leaving, leave } = useLeavingRows(new Set(entries?.map((entry) => entry.key)));
  const listed = entries !== null;
  const listedKept = useEffectEvent(() => roster._tag === "ready" && roster.stale);
  useEffect(() => {
    if (listed) rosterDrawn(!listedKept());
  }, [listed]);
  if (entries === null) return <Connecting />;
  const openTile = (tile: PinnedTile) => {
    switch (tile._tag) {
      case "bot":
        openConversation({ _tag: "bot", botId: tile.item.bot.id });
        return;
      case "room":
        openConversation({ _tag: "room", roomId: tile.item.room.id });
        return;
      case "app":
        navigation.push("app", { appId: tile.app.id });
    }
  };
  /**
   * Where a tile moves from its menu, among the tiles drawn. The whole strip
   * goes, with what this phone does not draw (behind the scenes, archived,
   * not loaded) kept in its place (`movePin`).
   */
  const movesOf = (tiles: ReadonlyArray<PinnedTile>, tile: PinnedTile): PinMoves | undefined => {
    if (pins === null) return undefined;
    const shown = tiles.map(pinKeyOf);
    const key = pinKeyOf(tile);
    const at = tiles.indexOf(tile);
    const to = (place: number) => () =>
      void client.arrangePins((strip) => movePin(strip, shown, key, place)).then(changeFailed());
    return {
      left: at > 0 ? to(at - 1) : null,
      right: at < tiles.length - 1 ? to(at + 1) : null,
    };
  };
  const pressTile = (tiles: ReadonlyArray<PinnedTile>, tile: PinnedTile, anchor: MenuAnchor) => {
    const moves = movesOf(tiles, tile);
    const more = moves === undefined ? {} : { moves };
    switch (tile._tag) {
      case "bot":
        setPressed({ item: tile.item, from: "pinned", anchor, ...more });
        return;
      case "room":
        setPressedRoom({ item: tile.item, from: "pinned", anchor, ...more });
        return;
      case "app":
        setPressedApp({ app: tile.app, anchor, ...more });
    }
  };
  // Folding a section fades its rows out as the rows under it close up; opening it, they fade in.
  const fold = (section: Section) => {
    const toggle = () =>
      toggleFolded(
        section.id,
        (sections ?? []).map((each) => each.id),
      );
    if (folded.has(section.id)) {
      toggle();
    } else {
      const at = entries.findIndex((entry) => entry.key === `section:${section.id}`);
      const next = entries.findIndex(
        (entry, index) => index > at && entry.kind !== "row" && entry.kind !== "empty",
      );
      const inside = entries.slice(at + 1, next === -1 ? undefined : next);
      leave(
        inside.map((entry) => entry.key),
        toggle,
      );
    }
  };
  const sectionEntries: ReadonlyArray<MenuEntry> =
    pressedSection === null
      ? []
      : [
          {
            label: t("roster.section.rename"),
            icon: Pencil,
            onPress: () => sectionActions.rename(pressedSection.section),
          },
          {
            label: t("roster.section.delete"),
            icon: Trash2,
            tone: "destructive",
            onPress: () => sectionActions.remove(pressedSection.section),
          },
        ];
  const newEntries: ReadonlyArray<MenuEntry> = [
    { label: t("roster.newBot"), icon: Bot, onPress: () => navigation.navigate("newBot") },
    { label: t("roster.newFromTemplate"), icon: FileInput, onPress: () => void pickTemplate() },
    // A room needs two bots: with fewer, the row says so and makes a bot instead.
    bots.size >= ROOM_MEMBERS.min
      ? {
          label: t("roster.newRoom"),
          icon: Users,
          onPress: () => navigation.navigate("roomForm", { form: { _tag: "create" } }),
        }
      : {
          label: t("roster.newRoom"),
          icon: Users,
          hint: t("roster.newRoom.needsBots"),
          onPress: () => navigation.navigate("newBot"),
        },
  ];
  return (
    <View className="flex-1 bg-background" style={{ paddingTop: insets.top }}>
      {probe}
      <View className="flex-row items-center gap-1 ps-5 pe-2 pt-3">
        {/* Alone on a phone the roster is titled; beside a conversation it needs no title. */}
        {sideBySide ? (
          <View className="flex-1" />
        ) : (
          <Text
            accessibilityRole="header"
            face="display"
            className="flex-1 text-3xl text-foreground"
            style={{ letterSpacing: displaySpacing(30) }}
          >
            {t("roster.label")}
          </Text>
        )}
        <PressScale
          depth="round"
          accessibilityRole="button"
          accessibilityLabel={t("roster.new")}
          ref={newButton}
          onPress={() =>
            newButton.current?.measureInWindow((x, y, width, height) =>
              setNewAt({ x, y, width, height }),
            )
          }
          className="size-11 items-center justify-center rounded-pill active:bg-muted"
        >
          <Icon icon={Plus} size="xl" color="accent-foreground" />
        </PressScale>
        <BrowserButton selected={selected?._tag === "bot" ? selected.botId : null} />
        <AppsEntry />
        <SettingsEntry />
      </View>
      <Menu
        anchor={newAt}
        onClose={() => setNewAt(null)}
        label={t("roster.new")}
        entries={newEntries}
      />
      <View className="mx-2 mt-2 mb-3 min-h-11 flex-row items-center gap-2 rounded-md bg-muted px-3">
        <Icon icon={Search} color="accent-muted-foreground" />
        <TextInput
          accessibilityLabel={t("roster.search")}
          value={query}
          onChangeText={setQuery}
          placeholder={t("roster.search")}
          placeholderTextColor={placeholder}
          autoCorrect={false}
          returnKeyType="search"
          className="min-h-11 flex-1 text-base text-foreground"
        />
        {searching && (
          <PressScale
            depth="round"
            accessibilityRole="button"
            accessibilityLabel={t("roster.search.clear")}
            onPress={() => setQuery("")}
            hitSlop={8}
            className="size-7 items-center justify-center rounded-pill"
          >
            <Icon icon={X} color="accent-muted-foreground" />
          </PressScale>
        )}
      </View>
      <ConnectionLine loaded />
      <UpdateNotice />
      <WhatsNewNotice />
      <WhatsNewAfterUpdate />
      <RoomMenu
        pressed={pressedRoom}
        onClose={() => setPressedRoom(null)}
        onLeave={(item, go) => leave([rosterKeyText(rosterKeyOf(item))], go)}
      />
      <Menu
        anchor={pressedSection?.anchor ?? null}
        onClose={() => setPressedSection(null)}
        label={
          pressedSection === null
            ? ""
            : t("roster.section.menu", { section: pressedSection.section.name })
        }
        entries={sectionEntries}
        edge="start"
        width={224}
        {...(pressedSection === null
          ? {}
          : {
              preview: (
                <SectionHeader
                  section={pressedSection.section}
                  height={pressedSection.anchor.height}
                  count={pressedSection.count}
                  unread={pressedSection.unread}
                  folded={pressedSection.folded}
                  lifted
                />
              ),
            })}
      />
      <PinnedAppMenu pressed={pressedApp} onClose={() => setPressedApp(null)} />
      <PairMenu pressed={pressedPair} onClose={() => setPressedPair(null)} />
      <TeamDrag
        items={roster._tag === "loading" ? [] : roster.value}
        scroll={{
          at: scroll.at,
          by: (dy) =>
            list.current?.scrollToOffset({
              offset: Math.max(0, scroll.at() + dy),
              animated: false,
            }),
        }}
        onLift={() => setPressed(null)}
      >
        {(scrolls, arriving) => (
          <>
            {/* In the drag's reach: its menu forms a room with another bot or a room. */}
            <BotMenu
              pressed={pressed}
              onClose={() => setPressed(null)}
              onLeave={(item, go) => leave([rosterKeyText(rosterKeyOf(item))], go)}
            />
            <AvatarHold held={scrolling}>
              <RowMoves
                motion={motion}
                leaving={leaving}
                entering={withoutCarried(entering, arriving)}
              >
                <FlatList
                  ref={list}
                  scrollEnabled={scrolls}
                  className="flex-1"
                  contentContainerStyle={{ paddingBottom: insets.bottom }}
                  keyboardShouldPersistTaps="handled"
                  keyboardDismissMode="on-drag"
                  data={entries}
                  keyExtractor={(entry) => entry.key}
                  ListEmptyComponent={
                    searching && !foundNoMessage ? undefined : (
                      <View className="min-h-80">
                        {searching ? (
                          <EmptyState
                            icon={SearchX}
                            title={t("roster.noMatch", { query: query.trim() })}
                          />
                        ) : (
                          <EmptyState
                            icon={Bot}
                            title={t("roster.empty")}
                            body={t("roster.empty.body")}
                            action={
                              <Button
                                variant="primary"
                                label={t("roster.newBot")}
                                onPress={() => navigation.navigate("newBot")}
                              />
                            }
                          />
                        )}
                      </View>
                    )
                  }
                  ListFooterComponent={
                    searching ? (
                      <MessageHits
                        view={messages.view}
                        onOpen={openMessage}
                        onMore={messages.loadMore}
                        onRetry={messages.retry}
                      />
                    ) : undefined
                  }
                  CellRendererComponent={ReorderCell}
                  renderScrollComponent={keptScroll}
                  // Android detaches rows laid out off screen by where they end up,
                  // so a row travelling across the view from above it to below it
                  // would never be drawn on the way.
                  removeClippedSubviews={false}
                  getItemLayout={rowLayout(entries)}
                  renderItem={({ item: entry }) => {
                    switch (entry.kind) {
                      case "pinned":
                        return (
                          <AvatarRow rows={onScreen} rowKey={entry.key}>
                            <PinnedStrip
                              tiles={entry.tiles}
                              columns={entry.columns}
                              width={width}
                              height={entry.height}
                              cell={entry.cell}
                              selectedKey={selectedText}
                              onOpen={openTile}
                              onMenu={(tile, anchor) => pressTile(entry.tiles, tile, anchor)}
                            />
                          </AvatarRow>
                        );
                      case "row": {
                        const { item } = entry;
                        const key = rosterKeyOf(item);
                        const selected = entry.key === selectedText;
                        return (
                          <AvatarRow rows={onScreen} rowKey={entry.key}>
                            <RowLift rowKey={entry.key} selected={selected}>
                              {(avatar) => (
                                <DropPlace
                                  dropKey={entry.key}
                                  item={key}
                                  shape="row"
                                  bot={item._tag === "bot" ? item.bot : null}
                                  avatar={item._tag === "bot" ? avatar : null}
                                >
                                  {(onHold) => (
                                    <RosterRow
                                      item={item}
                                      height={entry.height}
                                      selected={selected}
                                      avatarRef={avatar}
                                      entrance={
                                        entering.has(entry.key) && arriving?.key !== entry.key
                                      }
                                      arrivingFaces={
                                        arriving?.key === entry.key ? arriving.faces : undefined
                                      }
                                      onOpen={() => openConversation(key)}
                                      onMenu={(anchor) =>
                                        item._tag === "bot"
                                          ? setPressed({ item, from: "row", anchor })
                                          : setPressedRoom({ item, from: "row", anchor })
                                      }
                                      {...(onHold === undefined ? {} : { onHold })}
                                    />
                                  )}
                                </DropPlace>
                              )}
                            </RowLift>
                          </AvatarRow>
                        );
                      }
                      case "section":
                        return (
                          <SectionHeader
                            section={entry.section}
                            height={entry.height}
                            count={entry.count}
                            unread={entry.unread}
                            folded={entry.folded}
                            onToggle={() => fold(entry.section)}
                            onMenu={(anchor) =>
                              setPressedSection({
                                section: entry.section,
                                count: entry.count,
                                unread: entry.unread,
                                folded: entry.folded,
                                anchor,
                              })
                            }
                          />
                        );
                      case "empty":
                        return <SectionEmpty height={entry.height} />;
                      case "between":
                        return <BetweenHeader height={entry.height} />;
                      case "pair":
                        return (
                          <PairRow
                            pair={entry.pair}
                            height={entry.height}
                            onOpen={() =>
                              navigation.navigate("pair", { botIds: entry.pair.botIds })
                            }
                            onMenu={(anchor) =>
                              setPressedPair({ botIds: entry.pair.botIds, anchor })
                            }
                          />
                        );
                      case "backstage":
                        return (
                          <BackstageRow
                            items={entry.items}
                            pairs={entry.pairs}
                            height={entry.height}
                            onOpen={() => navigation.navigate("backstage")}
                          />
                        );
                    }
                  }}
                  scrollEventThrottle={16}
                  onScroll={(event) => scroll.to(event.nativeEvent.contentOffset.y)}
                  onViewableItemsChanged={onViewable}
                  viewabilityConfig={ON_SCREEN}
                  extraData={selectedText}
                  onScrollBeginDrag={() => {
                    onTaken();
                    scrolling.set(true);
                  }}
                  onScrollEndDrag={() => scrolling.set(false)}
                  onMomentumScrollBegin={() => scrolling.set(true)}
                  onMomentumScrollEnd={() => scrolling.set(false)}
                />
              </RowMoves>
            </AvatarHold>
          </>
        )}
      </TeamDrag>
    </View>
  );
}

/**
 * The way behind the scenes, at the end of the list: how many conversations
 * are there, the bots and rooms and the pairs of bots, and a chevron to the
 * screen that lists them.
 */
function BackstageRow({
  items,
  pairs,
  height,
  onOpen,
}: {
  readonly items: ReadonlyArray<RosterItem>;
  readonly pairs: number;
  readonly height: number;
  readonly onOpen: () => void;
}) {
  const { t, plural } = useI18n();
  const count = items.length + pairs;
  const unread = items.some((item) => item.unread);
  return (
    <PressScale
      depth="row"
      accessibilityRole="button"
      accessibilityLabel={[plural("backstage.count", count), unread ? t("roster.unread") : null]
        .filter((part) => part !== null)
        .join(", ")}
      onPress={onOpen}
      className="mx-2 flex-row items-center gap-2 rounded-lg px-3 active:bg-muted"
      style={{ height }}
    >
      <Text className="text-base text-muted-foreground">{t("backstage.row", { count })}</Text>
      {unread && <View className="size-2 rounded-pill bg-accent" />}
      <Icon icon={ChevronRight} color="accent-muted-foreground" />
    </PressScale>
  );
}

/** The conversation beside the roster. */
function Pane({
  item: key,
  onOpenDetails,
  onClose,
  compose,
  onComposed,
  at,
  onShown,
}: {
  readonly item: RosterItemKey;
  readonly onOpenDetails: () => void;
  readonly onClose: () => void;
  /** Its composer takes the focus (`useComposeIn`). */
  readonly compose: boolean;
  readonly onComposed: () => void;
  /** A message it shows (`useOpenMessage`). */
  readonly at: EntryId | undefined;
  readonly onShown: () => void;
}) {
  const found = useRosterItem(key);
  const openConversation = useOpenConversation();
  if (found._tag === "loading") return <Connecting />;
  if (found._tag === "gone") return <Gone onBack={onClose} />;
  return (
    <ConversationView
      item={found.item}
      onBack={null}
      onOpenDetails={onOpenDetails}
      onOpen={openConversation}
      onGone={onClose}
      compose={compose}
      onComposed={onComposed}
      at={at}
      onShown={onShown}
    />
  );
}

/** Beside the roster, before a conversation is picked. */
function NoSelection() {
  const { t } = useI18n();
  return (
    <View className="flex-1 bg-background">
      <EmptyState
        picture={
          <View className="flex-row items-end gap-2">
            {avatarEnsemble.map(({ avatar, size }) => (
              <BotAvatar
                key={avatar.shape}
                avatar={avatar}
                seed={`welcome-${avatar.shape}`}
                state="idle"
                size={size}
              />
            ))}
          </View>
        }
        title={t("empty.noSelection.title")}
        body={t("empty.noSelection.body")}
      />
    </View>
  );
}
