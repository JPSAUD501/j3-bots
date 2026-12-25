// SPDX-License-Identifier: AGPL-3.0-or-later
import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import {
  type Avatar,
  type Bot,
  type BotAppId,
  type BotAppSummary,
  type BotId,
  type PinKey,
  pinKeyText,
  type RosterItem,
  type RosterItemKey,
  type Section,
  type SectionId,
  SECTION_NAME_LENGTH,
} from "@j3-bots/contracts";
import {
  type BotItem,
  type PinnedTile as PinnedTileModel,
  pinKeyOf,
  type RoomItem,
  rosterKeyOf,
  rosterKeyText,
} from "@j3-bots/client-runtime/presentation";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  PinOffIcon,
  TheaterIcon,
} from "lucide-react";
import {
  type ComponentProps,
  type ReactElement,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useBots, useI18n } from "../app/context";
import { cn } from "../lib/cn";
import type { DataAttributes } from "../lib/dataAttributes";
import { LiveBotAvatar } from "./avatar/mood";
import { RoomAvatar } from "./avatar/RoomAvatar";
import { AppTile } from "./apps/parts";
import { MenuItem, MenuSeparator } from "./ui/menu";
import { AvatarMarks } from "./avatar/AvatarMarks";
import { cardFace, cardRegion, useBotCard } from "./BotCard";
import { PLACE } from "./keptFocus";
import { type RosterMenuContext, RosterItemRows, SectionRowsOf, WithMenu } from "./RosterMenu";
import { RosterRow } from "./RosterRow";
import { RowList } from "./RowList";
import { useArrivingFaces, useTeamDrag } from "./teamDrag/TeamDrag";
import { Button } from "./ui/button";
import { Icon } from "./ui/icon";
import { EmptyLine } from "./ui/empty";

const isSelected = (item: RosterItem, selected: RosterItemKey | null) =>
  item._tag === "bot"
    ? selected?._tag === "bot" && selected.botId === item.bot.id
    : selected?._tag === "room" && selected.roomId === item.room.id;

/** A room row's members' avatars, for the bots still there; none for a bot row. */
export const memberAvatarsOf = (
  item: RosterItem,
  bots: ReadonlyMap<BotId, Bot>,
): ReadonlyArray<{ readonly id: BotId; readonly avatar: Avatar }> =>
  item._tag === "room"
    ? item.room.members.flatMap((id) => {
        const bot = bots.get(id);
        return bot ? [{ id: bot.id, avatar: bot.profile.avatar }] : [];
      })
    : [];

const FOLDED_KEY = "j3:roster:folded";
const Folded = Schema.fromJsonString(Schema.Array(Schema.String));

/** Which sections are folded, and the way to fold or unfold one. */
export interface FoldedSections {
  readonly has: (sectionId: SectionId) => boolean;
  readonly set: (sectionId: SectionId, fold: boolean) => void;
}

/**
 * The sections the operator has folded, remembered in this browser: folding
 * is how one screen shows the roster, not part of the roster itself. What it
 * remembers is only ever the sections that still exist.
 */
export function useFoldedSections(sections: ReadonlyArray<Section> | null): FoldedSections {
  const [folded, setFolded] = useState<ReadonlySet<string>>(() => {
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(FOLDED_KEY);
    } catch {
      // Storage can be unavailable (private windows, blocked site data): every section starts open.
    }
    return new Set(
      Option.getOrElse(Schema.decodeUnknownOption(Folded)(raw), (): ReadonlyArray<string> => []),
    );
  });
  return {
    has: (id) => folded.has(id),
    set: (id, fold) => {
      const existing = new Set<string>((sections ?? []).map((section) => section.id));
      const next = new Set([...folded].filter((known) => existing.has(known)));
      if (fold) next.add(id);
      else next.delete(id);
      setFolded(next);
      try {
        localStorage.setItem(FOLDED_KEY, JSON.stringify([...next]));
      } catch {
        // The fold still applies to this page; it is just not remembered.
      }
    },
  };
}

interface PinnedTileProps extends useRender.ComponentProps<"button"> {
  readonly item: BotItem;
  readonly selected: boolean;
}

/** A pinned bot: its avatar large, its name under it, and a dot while something is unread. */
function PinnedTile({ item, selected, render, ...props }: PinnedTileProps) {
  const { t } = useI18n();
  const { faces } = useTeamDrag();
  const { bot } = item;
  const key = rosterKeyText(rosterKeyOf(item));
  // Its face and name open its card, over its face, as a roster row's do (decision 0102).
  const card = useBotCard(bot.id);
  const own: ComponentProps<"button"> & DataAttributes = {
    className:
      "group/row pressable flex w-full flex-col items-center gap-1.5 rounded-lg pt-2 pb-2 hover:bg-row-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent data-selected:bg-muted",
    type: render ? undefined : "button",
    "data-selected": selected ? "" : undefined,
    "aria-current": selected ? "page" : undefined,
    "data-roster-row": key,
    ...cardRegion,
    ...card.focus,
    children: (
      <>
        <span
          {...card.hover}
          {...cardFace}
          className="flex h-15 items-end justify-center [--avatar-cutout:var(--sidebar)] group-hover/row:[--avatar-cutout:var(--row-hover)] group-data-selected/row:[--avatar-cutout:var(--muted)]"
        >
          <AvatarMarks primary={bot.primary} size={52}>
            <LiveBotAvatar
              bot={bot}
              unread={item.unread}
              lastEntry={item.lastEntry}
              size={52}
              ref={faces.ref(key)}
            />
          </AvatarMarks>
        </span>
        <span className="flex max-w-full items-center gap-1">
          <span
            {...card.hover}
            className={cn("truncate text-xs", item.unread ? "font-semibold" : "font-medium")}
          >
            {bot.profile.name}
          </span>
          {/* The tile has room for the name alone; its title is still heard. */}
          {bot.profile.title !== "" && <span className="sr-only">, {bot.profile.title}</span>}
          {item.unread && (
            <span className="size-1.5 shrink-0 rounded-pill bg-accent">
              <span className="sr-only">{t("roster.unread")}</span>
            </span>
          )}
        </span>
      </>
    ),
  };
  return useRender({ defaultTagName: "button", render, props: mergeProps<"button">(own, props) });
}

/** What the Pinned strip does beyond the roster's rows: its apps, and its order. */
/** What an app's tile in the Pinned strip leads to and does. */
export interface PinnedApps {
  /** The element an app's tile renders as: a link to the app's own screen. */
  readonly appLink: (appId: BotAppId) => ReactElement;
  /** The app open on its own screen, if one is. */
  readonly selectedApp: BotAppId | null;
  readonly unpinApp: (appId: BotAppId) => void;
}

export interface PinnedStripActions extends PinnedApps {
  /** Moves a tile to `to` among those drawn; null where the server does not order the strip. */
  readonly move: ((key: PinKey, to: number) => void) | null;
}

/**
 * The Pinned strip, above everything else, as a grid of large tiles: bots,
 * rooms and apps, in the order the person gave it, which they change by
 * dragging a tile or with Move left and Move right in its menu.
 */
export function PinnedStrip({
  tiles,
  selected,
  rowLink,
  menu,
  actions,
}: {
  tiles: ReadonlyArray<PinnedTileModel>;
  selected: RosterItemKey | null;
  rowLink: (item: RosterItem) => ReactElement;
  menu: RosterMenuContext;
  actions: PinnedStripActions;
}) {
  const { t } = useI18n();
  const [dragged, setDragged] = useState<PinKey | null>(null);
  const { move } = actions;
  const { teams } = useTeamDrag();
  // A bot's tile is picked up as any bot is (`TeamDrag`): dropped on a tile it puts them
  // together, dropped between two it moves there. A room's or an app's is dragged to move it.
  const moveTo = useEffectEvent((key: PinKey, to: number) => move?.(key, to));
  const ordered = move !== null;
  useEffect(() => {
    if (teams === null) return;
    teams.setStrip(ordered ? { move: moveTo } : null);
    return () => teams.setStrip(null);
  }, [teams, ordered]);
  return (
    <section
      aria-label={t("roster.pinned")}
      data-pinned-strip=""
      className="grid grid-cols-4 gap-1 pb-2"
    >
      {tiles.map((tile, index) => {
        const key = pinKeyOf(tile);
        const name = tile._tag === "app" ? tile.app.name : tileName(tile);
        const moveRows =
          move === null ? null : (
            <MoveRows
              onLeft={index > 0 ? () => move(key, index - 1) : null}
              onRight={index < tiles.length - 1 ? () => move(key, index + 1) : null}
            />
          );
        return (
          <div
            key={pinKeyText(key)}
            className="min-w-0"
            data-pin-index={index}
            draggable={move !== null && (teams === null || tile._tag !== "bot")}
            onDragStart={(event) => {
              // A bot's tile picked up by the team drag, which cancels the native drag: no
              // drag of the strip's starts, and none would end.
              if (event.defaultPrevented) return;
              event.dataTransfer.effectAllowed = "move";
              setDragged(key);
            }}
            onDragOver={(event) => {
              if (dragged === null) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = "move";
            }}
            onDrop={(event) => {
              if (dragged === null || move === null) return;
              event.preventDefault();
              move(dragged, index);
              setDragged(null);
            }}
            onDragEnd={() => setDragged(null)}
          >
            <WithMenu
              rows={
                <>
                  {tile._tag === "app" ? (
                    <MenuItem
                      icon={<Icon icon={PinOffIcon} />}
                      onClick={() => actions.unpinApp(tile.app.id)}
                    >
                      {t("roster.unpin")}
                    </MenuItem>
                  ) : (
                    <RosterItemRows item={tile.item} menu={menu} />
                  )}
                  {moveRows !== null && <MenuSeparator />}
                  {moveRows}
                </>
              }
              label={t("roster.menu", { name })}
              className={cn(
                "min-w-0",
                dragged !== null && pinKeyText(dragged) === pinKeyText(key) && "opacity-50",
              )}
              buttonClassName="top-0.5 right-0.5"
            >
              {tile._tag === "bot" ? (
                <PinnedTile
                  item={tile.item}
                  selected={isSelected(tile.item, selected)}
                  render={rowLink(tile.item)}
                />
              ) : tile._tag === "room" ? (
                <PinnedRoom
                  item={tile.item}
                  selected={isSelected(tile.item, selected)}
                  render={rowLink(tile.item)}
                />
              ) : (
                <PinnedApp
                  app={tile.app}
                  selected={actions.selectedApp === tile.app.id}
                  render={actions.appLink(tile.app.id)}
                />
              )}
            </WithMenu>
          </div>
        );
      })}
    </section>
  );
}

const tileName = (tile: Exclude<PinnedTileModel, { readonly _tag: "app" }>) =>
  tile._tag === "bot" ? tile.item.bot.profile.name : tile.item.room.name;

/** Move left and Move right, for a tile's place in the strip without dragging. */
function MoveRows({
  onLeft,
  onRight,
}: {
  onLeft: (() => void) | null;
  onRight: (() => void) | null;
}) {
  const { t } = useI18n();
  return (
    <>
      {onLeft !== null && (
        <MenuItem icon={<Icon icon={ArrowLeftIcon} />} onClick={onLeft}>
          {t("roster.moveLeft")}
        </MenuItem>
      )}
      {onRight !== null && (
        <MenuItem icon={<Icon icon={ArrowRightIcon} />} onClick={onRight}>
          {t("roster.moveRight")}
        </MenuItem>
      )}
    </>
  );
}

const tileClass =
  "group/row pressable flex w-full flex-col items-center gap-1.5 rounded-lg pt-2 pb-2 hover:bg-row-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent data-selected:bg-muted";

interface PinnedRoomProps extends useRender.ComponentProps<"button"> {
  readonly item: RoomItem;
  readonly selected: boolean;
}

/** A pinned room: its members' faces, its name under them, and a dot while something is unread. */
function PinnedRoom({ item, selected, render, ...props }: PinnedRoomProps) {
  const { t } = useI18n();
  const bots = useBots();
  const { room } = item;
  const arriving = useArrivingFaces(rosterKeyText(rosterKeyOf(item)));
  const own: ComponentProps<"button"> & DataAttributes = {
    className: tileClass,
    type: render ? undefined : "button",
    "data-selected": selected ? "" : undefined,
    "aria-current": selected ? "page" : undefined,
    "data-roster-row": rosterKeyText(rosterKeyOf(item)),
    children: (
      <>
        <span className="flex h-15 w-13 items-end justify-center">
          <RoomAvatar
            members={memberAvatarsOf(item, bots)}
            size={52}
            {...(arriving === undefined ? {} : { hidden: arriving })}
          />
        </span>
        <span className="flex max-w-full items-center gap-1">
          <span className={cn("truncate text-xs", item.unread ? "font-semibold" : "font-medium")}>
            {room.name}
          </span>
          {item.unread && (
            <span className="size-1.5 shrink-0 rounded-pill bg-accent">
              <span className="sr-only">{t("roster.unread")}</span>
            </span>
          )}
        </span>
      </>
    ),
  };
  return useRender({ defaultTagName: "button", render, props: mergeProps<"button">(own, props) });
}

interface PinnedAppProps extends useRender.ComponentProps<"a"> {
  readonly app: BotAppSummary;
  readonly selected: boolean;
}

/** A pinned app: its mark in its maker's color, and its name. */
function PinnedApp({ app, selected, render, ...props }: PinnedAppProps) {
  const own: ComponentProps<"a"> & DataAttributes = {
    className: tileClass,
    "data-selected": selected ? "" : undefined,
    "aria-current": selected ? "page" : undefined,
    children: (
      <>
        <span className="flex h-15 w-13 items-end justify-center">
          <AppTile app={app} size={46} />
        </span>
        <span className="max-w-full truncate text-xs font-medium">{app.name}</span>
      </>
    ),
  };
  return useRender({ defaultTagName: "a", render, props: mergeProps<"a">(own, props) });
}

/** A section's name, being typed: Enter or leaving the field keeps it, Escape does not. */
function SectionNameField({
  name,
  typed,
  onType,
  onDone,
}: {
  name: string;
  /** What was typed so far, or null before anything was. */
  typed: string | null;
  onType: (typed: string) => void;
  /** The name typed, or null to leave the section as it was; and whether a key said so. */
  onDone: (name: string | null, byKey: boolean) => void;
}) {
  const { t } = useI18n();
  const value = typed ?? name;
  const done = (byKey: boolean) => {
    const trimmed = value.trim();
    onDone(trimmed === "" ? null : trimmed, byKey);
  };
  return (
    <input
      // The field appears because the operator asked to name the section: it takes focus.
      autoFocus
      value={value}
      maxLength={SECTION_NAME_LENGTH}
      aria-label={t("roster.section.name")}
      onChange={(event) => onType(event.currentTarget.value)}
      onFocus={(event) => {
        const field = event.currentTarget;
        if (typed === null) field.select();
        else field.setSelectionRange(typed.length, typed.length);
      }}
      onBlur={() => done(false)}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          done(true);
        } else if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          onDone(null, true);
        }
      }}
      className="h-8 w-full rounded-md bg-muted px-3 text-xs font-semibold text-foreground outline-2 outline-accent"
    />
  );
}

/**
 * A named group of bots: its header folds and unfolds it, and carries its
 * menu. An empty section says so, so it stays a place a bot can be moved to.
 */
export function SectionBlock({
  section,
  index,
  sections,
  unread,
  folded,
  onFold,
  naming,
  onType,
  onStartRename,
  onRename,
  menu,
  children,
}: {
  section: Section;
  index: number;
  sections: ReadonlyArray<Section>;
  /** Whether a bot in it has something unread: a folded section still says so. */
  unread: boolean;
  folded: boolean;
  onFold: (fold: boolean) => void;
  /**
   * Its name being typed in place of its header, with what was typed so far,
   * which outlives this block: a section shown before the server made it may
   * come back under another id. Null while it is not.
   */
  naming: { readonly typed: string | null } | null;
  onType: (typed: string) => void;
  onStartRename: () => void;
  onRename: (name: string | null) => void;
  menu: RosterMenuContext;
  /** Its rows, or nothing when it has no bot. */
  children: ReactNode;
}) {
  const { t } = useI18n();
  const chevron = folded ? ChevronRightIcon : ChevronDownIcon;
  const bodyId = `roster-section-${section.id}`;
  // A key that ends the naming leaves the keyboard on the header the field stood for.
  const header = useRef<HTMLButtonElement>(null);
  const namedByKey = useRef(false);
  useLayoutEffect(() => {
    if (naming !== null || !namedByKey.current) return;
    namedByKey.current = false;
    header.current?.focus();
  }, [naming]);
  return (
    <section aria-label={section.name} className="mt-2">
      {naming !== null ? (
        <SectionNameField
          name={section.name}
          typed={naming.typed}
          onType={onType}
          onDone={(name, byKey) => {
            namedByKey.current = byKey;
            onRename(name);
          }}
        />
      ) : (
        <WithMenu
          rows={
            <SectionRowsOf
              section={section}
              index={index}
              sections={sections}
              menu={menu}
              onRename={onStartRename}
            />
          }
          label={t("roster.section.menu", { section: section.name })}
          className=""
          buttonClassName="top-0 right-0"
        >
          <button
            ref={header}
            type="button"
            aria-expanded={!folded}
            aria-controls={bodyId}
            onClick={() => onFold(!folded)}
            className="pressable flex h-8 w-full cursor-pointer items-center gap-1.5 rounded-md ps-3 pe-10 text-start text-xs font-semibold text-muted-foreground hover:bg-row-hover hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
          >
            <Icon icon={chevron} size="sm" />
            <span className="truncate">{section.name}</span>
            {folded && unread && (
              <span className="size-1.5 shrink-0 rounded-pill bg-accent">
                <span className="sr-only">{t("roster.unread")}</span>
              </span>
            )}
          </button>
        </WithMenu>
      )}
      {!folded && (
        <div id={bodyId}>
          {children ?? (
            <p className="py-2 ps-8 pe-3 text-xs text-muted-foreground">
              {t("roster.section.empty")}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

/**
 * The last row of the roster: how many conversations are behind the scenes,
 * the bots and rooms there and the pairs of bots that wrote each other, and
 * the way to them.
 */
export function BackstageRow({
  items,
  pairs,
  onOpen,
}: {
  items: ReadonlyArray<RosterItem>;
  /** How many pairs of bots wrote each other, which are never unread. */
  pairs: number;
  onOpen: () => void;
}) {
  const { t } = useI18n();
  const unread = items.some((item) => item.unread);
  return (
    <button
      type="button"
      data-place="backstage"
      onClick={onOpen}
      className="pressable mt-2 flex h-10 w-full cursor-pointer items-center gap-3 rounded-lg px-3 text-start text-sm text-muted-foreground hover:bg-row-hover hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent pointer-coarse:h-(--layout-touch-target)"
    >
      <Icon icon={TheaterIcon} />
      <span className="min-w-0 flex-1 truncate tabular-nums">
        {t("backstage.row", { count: items.length + pairs })}
      </span>
      {unread && (
        <span className="size-2 shrink-0 rounded-pill bg-accent">
          <span className="sr-only">{t("roster.unread")}</span>
        </span>
      )}
      <Icon icon={ChevronRightIcon} />
    </button>
  );
}

/**
 * The bots and rooms behind the scenes, each still a way into its
 * conversation, and each with Bring back to the list, then the pairs of bots
 * that wrote each other ("Between bots"), which live here.
 */
export function Backstage({
  items,
  between,
  selected,
  rowLink,
  onBack,
  onBringBack,
}: {
  items: ReadonlyArray<RosterItem>;
  /** The "Between bots" section, or null while no pair of bots wrote each other. */
  between: ReactNode;
  selected: RosterItemKey | null;
  rowLink: (item: RosterItem) => ReactElement;
  onBack: () => void;
  onBringBack: (item: RosterItem) => void;
}) {
  const { t } = useI18n();
  const bots = useBots();
  return (
    <section aria-labelledby="roster-backstage-title">
      <div className="flex items-center gap-1 pb-1">
        <Button
          variant="ghost-muted"
          size="icon-sm"
          aria-label={t("backstage.back")}
          data-roster-back=""
          onClick={onBack}
        >
          <Icon icon={ChevronLeftIcon} />
        </Button>
        <h2 id="roster-backstage-title" className="text-sm font-semibold">
          {t("backstage.title")}
        </h2>
      </div>
      <RowList
        items={items}
        keyOf={(item) => rosterKeyText(rosterKeyOf(item))}
        empty={
          between === null && (
            <div className="px-5 py-2">
              <EmptyLine>{t("backstage.empty")}</EmptyLine>
            </div>
          )
        }
      >
        {(item) => (
          <div {...{ [PLACE]: "" }} className="flex items-center gap-1">
            <div className="min-w-0 flex-1">
              <RosterRow
                item={item}
                memberAvatars={memberAvatarsOf(item, bots)}
                selected={isSelected(item, selected)}
                render={rowLink(item)}
              />
            </div>
            <Button
              variant="secondary"
              size="sm"
              aria-label={t("backstage.bringBackName", {
                name: item._tag === "bot" ? item.bot.profile.name : item.room.name,
              })}
              onClick={() => onBringBack(item)}
            >
              {t("backstage.bringBack")}
            </Button>
          </div>
        )}
      </RowList>
      {between}
    </section>
  );
}
