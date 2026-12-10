// SPDX-License-Identifier: AGPL-3.0-or-later
import { type BotItem, rosterKeyOf, rosterKeyText } from "@j3-bots/client-runtime/presentation";
import { useJ3Client, useReadable } from "@j3-bots/client-runtime/react";
import { deleteBotText } from "@j3-bots/client-runtime/wording";
import type { Section } from "@j3-bots/contracts";
import { useNavigation } from "@react-navigation/native";
import {
  CheckCheck,
  ChevronLeft,
  Ellipsis,
  Share2,
  Folder,
  FolderInput,
  FolderMinus,
  FolderPlus,
  Info,
  ListPlus,
  MessageSquareDot,
  Pencil,
  Pin,
  PinOff,
  RotateCcw,
  Star,
  Tag,
  Theater,
  Trash2,
  Users,
  Bot as BotIcon,
} from "lucide-react-native";
import { useState } from "react";
import { useConfirm } from "../confirm.tsx";
import { useBotActions } from "../details/actions.ts";
import { useI18n } from "../i18n.ts";
import type { Navigation } from "../navigation.tsx";
import { useBots } from "../presentation.tsx";
import { useFolded } from "../screens/folded.ts";
import { useBotPlacing } from "../screens/placing.ts";
import { useShareBotTemplate } from "../template/share.ts";
import { Menu, type MenuAnchor, type MenuEntry } from "./Menu.tsx";
import { moveEntries, type PinMoves } from "./pinMoves.ts";
import { PinnedBot } from "./PinnedStrip.tsx";
import { RosterRow } from "./RosterRow.tsx";
import { useTeams } from "./teamDrag/TeamDrag.tsx";

/**
 * A bot the operator long-pressed: its row, or its avatar in the pinned band,
 * and where that is on screen, which is drawn again over the scrim.
 */
export interface PressedBot {
  readonly item: BotItem;
  readonly from: "row" | "pinned";
  readonly anchor: MenuAnchor;
  /** Pressed in the Pinned strip, where it moves left or right. */
  readonly moves?: PinMoves;
}

/** The menu's width when there is room for it: wide enough for its longest row on one line. */
const WIDTH = 264;

type Page = "main" | "sections" | "more" | "team";

/**
 * What the operator can do to a bot from the roster, opened by a long press
 * on its row or its pinned avatar: mark its conversation read or unread, pin
 * or unpin it, in the Pinned strip move it left or right, put it in a section, make it the primary bot, move it behind
 * the scenes, and under More what its details offer (the details, its
 * profile, sharing it as a template, a fresh start and deleting it). A bot
 * with no title offers first to give it one. A bot behind the scenes,
 * which a search finds, offers Bring back to the list in place of Pin and
 * Move behind the scenes. The system's Back on a page a row opened goes back
 * to the first page. Sections and Mark as unread are offered once the roster
 * has loaded its sections; Mark as read, only with the preview's place to
 * read through. `onLeave` hears of a row about to
 * leave the list by the operator's hand, before the server has it, so it can
 * go smoothly.
 */
export function BotMenu({
  pressed,
  onClose,
  onLeave,
}: {
  readonly pressed: PressedBot | null;
  readonly onClose: () => void;
  readonly onLeave: (bot: BotItem) => void;
}) {
  const i18n = useI18n();
  const { t } = i18n;
  const navigation = useNavigation<Navigation>();
  const placing = useBotPlacing();
  const actions = useBotActions();
  const confirm = useConfirm();
  const shareTemplate = useShareBotTemplate();
  const sections = useReadable(useJ3Client().sections);
  const folded = useFolded();
  const bots = useBots();
  const teams = useTeams();
  const roster = useReadable(useJ3Client().roster);
  const [page, setPage] = useState<Page>("main");
  // Each long press opens on the first page.
  const [shownFor, setShownFor] = useState(pressed);
  if (pressed !== shownFor) {
    setShownFor(pressed);
    setPage("main");
  }
  if (pressed === null) {
    return <Menu anchor={null} onClose={onClose} label="" entries={[]} />;
  }
  const { item } = pressed;
  const { bot } = item;
  const name = bot.profile.name;
  // A row moved into a folded section leaves the list; a pinned bot stays in its band.
  const moveTo = (section: Section | null) => {
    if (section !== null && folded.has(section.id) && pressed.from === "row") onLeave(item);
    placing.move(bot, section);
  };
  const order = item.lastEntry?.order ?? null;
  const reading: ReadonlyArray<MenuEntry> = item.unread
    ? order === null
      ? []
      : [
          {
            label: t("roster.markRead"),
            icon: CheckCheck,
            onPress: () => placing.markRead(item),
          },
        ]
    : sections === null || item.lastEntry === null
      ? []
      : [
          {
            label: t("roster.markUnread"),
            icon: MessageSquareDot,
            onPress: () => placing.markUnread(bot),
          },
        ];
  const filing: ReadonlyArray<MenuEntry> =
    sections === null
      ? []
      : sections.length === 0
        ? [
            {
              label: t("roster.newSection"),
              icon: FolderPlus,
              onPress: () => placing.moveToNew(bot),
            },
          ]
        : [
            {
              label: t("roster.moveToSection"),
              icon: FolderInput,
              opens: "page",
              onPress: () => setPage("sections"),
            },
          ];
  // A bot behind the scenes, which only a search lists, is pinned by nothing but bringing it back.
  const placement: ReadonlyArray<MenuEntry> = bot.hidden
    ? []
    : [
        bot.pinned
          ? { label: t("roster.unpin"), icon: PinOff, onPress: () => placing.unpin(bot) }
          : {
              label: t("roster.pin"),
              icon: Pin,
              onPress: () => {
                onLeave(item);
                placing.pin(bot);
              },
            },
      ];
  // A bot with no title: the way to give it one, until it has one.
  const naming: ReadonlyArray<MenuEntry> =
    bot.profile.title === ""
      ? [
          {
            label: t("roster.giveTitle"),
            icon: Tag,
            onPress: () => navigation.navigate("editBot", { botId: bot.id, at: "title" }),
          },
        ]
      : [];
  // The bots and rooms this one can be put with, as a drop on them would (decision 0185):
  // bots, then rooms, each by name. A full room shows, and says so.
  const choices =
    teams === null || roster._tag === "loading"
      ? []
      : roster.value.flatMap((each) => {
          if (each._tag === "bot" ? each.bot.hidden : each.room.hidden) return [];
          const outcome = teams.outcome(bot.id, rosterKeyOf(each));
          return outcome._tag === "none" ? [] : [{ each, full: outcome._tag === "full" }];
        });
  const byName = (a: { readonly name: string }, b: { readonly name: string }) =>
    a.name.localeCompare(b.name, i18n.locale);
  const team: ReadonlyArray<MenuEntry> = [
    ...choices
      .flatMap(({ each }) => (each._tag === "bot" ? [{ name: each.bot.profile.name, each }] : []))
      .toSorted(byName),
    ...choices
      .flatMap(({ each, full }) =>
        each._tag === "room" ? [{ name: each.room.name, each, full }] : [],
      )
      .toSorted(byName),
  ].map((choice): MenuEntry => ({
    key: rosterKeyText(rosterKeyOf(choice.each)),
    label: choice.name,
    icon: choice.each._tag === "bot" ? BotIcon : Users,
    ...("full" in choice && choice.full ? { hint: t("teamDrag.full", { room: choice.name }) } : {}),
    onPress: () => teams?.put(bot.id, rosterKeyOf(choice.each)),
  }));
  const forming: ReadonlyArray<MenuEntry> =
    team.length === 0 || bot.hidden
      ? []
      : [
          {
            label: t("teamDrag.formWith"),
            icon: Users,
            opens: "page",
            onPress: () => setPage("team"),
          },
        ];
  const main: ReadonlyArray<MenuEntry> = [
    ...reading,
    ...naming,
    ...placement,
    ...moveEntries(pressed.moves, t),
    ...forming,
    ...filing,
    ...(bot.primary
      ? []
      : [
          {
            // With a primary bot already, this one takes its place, and the row says so.
            label: [...bots.values()].some((each) => each.primary)
              ? t("roster.replacePrimary")
              : t("roster.makePrimary"),
            icon: Star,
            onPress: () => placing.makePrimary(bot),
          },
        ]),
    bot.hidden
      ? { label: t("backstage.bringBack"), icon: ListPlus, onPress: () => placing.bringBack(bot) }
      : {
          label: t("backstage.move"),
          icon: Theater,
          onPress: () => {
            onLeave(item);
            placing.moveBackstage(bot);
          },
        },
    { label: t("roster.more"), icon: Ellipsis, opens: "page", onPress: () => setPage("more") },
  ];
  const back: MenuEntry = {
    label: t("roster.menu.back"),
    icon: ChevronLeft,
    opens: "back",
    onPress: () => setPage("main"),
  };
  const current = sections?.find((section) => section.id === bot.sectionId) ?? null;
  const filed: ReadonlyArray<MenuEntry> = [
    back,
    // Two sections may share a name, so each row is known by its section. The bot's own is
    // checked, and choosing it only closes the menu.
    ...(sections ?? []).map((section): MenuEntry => ({
      key: section.id,
      label: section.name,
      icon: Folder,
      ...(section.id === current?.id ? { checked: true } : {}),
      onPress: () => {
        if (section.id !== current?.id) moveTo(section);
      },
    })),
    { label: t("roster.newSection"), icon: FolderPlus, onPress: () => placing.moveToNew(bot) },
    ...(current === null
      ? []
      : [
          {
            label: t("roster.leaveSection", { section: current.name }),
            icon: FolderMinus,
            onPress: () => moveTo(null),
          },
        ]),
  ];
  const key = { _tag: "bot", botId: bot.id } as const;
  const more: ReadonlyArray<MenuEntry> = [
    back,
    {
      label: t("roster.openDetails"),
      icon: Info,
      onPress: () => navigation.navigate("details", { item: key }),
    },
    {
      label: t("details.editProfile", { name }),
      icon: Pencil,
      onPress: () => navigation.navigate("editBot", { botId: bot.id }),
    },
    {
      label: t("details.shareTemplate"),
      icon: Share2,
      onPress: () => shareTemplate(bot.id),
    },
    {
      label: t("details.freshStart"),
      icon: RotateCcw,
      onPress: () =>
        confirm({
          title: t("details.freshStart.title", { name }),
          body: t("details.freshStart.body", { name }),
          cancel: t("details.freshStart.cancel"),
          confirm: t("details.freshStart"),
          onConfirm: () => actions.freshStart(bot),
        }),
    },
    {
      label: t("details.delete", { name }),
      icon: Trash2,
      tone: "destructive",
      onPress: () =>
        confirm({
          title: t("details.delete.title", { name }),
          body: deleteBotText(item, i18n),
          cancel: t("details.delete.cancel", { name }),
          confirm: t("details.delete", { name }),
          onConfirm: () => {
            onLeave(item);
            void actions.remove(bot);
          },
        }),
    },
  ];
  return (
    <Menu
      anchor={pressed.anchor}
      onClose={onClose}
      label={t("roster.menu", { name })}
      entries={
        page === "main"
          ? main
          : page === "sections"
            ? filed
            : page === "team"
              ? [back, ...team]
              : more
      }
      page={page}
      {...(page === "main" ? {} : { onBack: () => setPage("main") })}
      edge="start"
      width={WIDTH}
      preview={
        pressed.from === "row" ? (
          <RosterRow item={item} height={pressed.anchor.height} selected lifted />
        ) : (
          <PinnedBot item={item} height={pressed.anchor.height} selected />
        )
      }
    />
  );
}
