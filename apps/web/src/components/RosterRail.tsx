// SPDX-License-Identifier: AGPL-3.0-or-later
import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import type { RosterItem, RosterItemKey, Section } from "@j3-bots/contracts";
import {
  arrangeRoster,
  orderRoster,
  rosterKeyOf,
  rosterKeyText,
} from "@j3-bots/client-runtime/presentation";
import { cardStatus, type LineTone, rosterLine } from "@j3-bots/client-runtime/wording";
import { SearchIcon } from "lucide-react";
import {
  type ComponentProps,
  Fragment,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  type Ref,
} from "react";
import { useBots, useI18n, usePresentation } from "../app/context";
import { cn } from "../lib/cn";
import type { DataAttributes } from "../lib/dataAttributes";
import { RoomAvatar } from "./avatar/BotAvatar";
import { LiveBotAvatar } from "./avatar/mood";
import { PrimaryBadge } from "./avatar/PrimaryBadge";
import { cardFace, cardRegion, statusDot, useBotCard } from "./BotCard";
import { NewMenu } from "./Roster";
import { type FoldedSections, memberAvatarsOf } from "./RosterGroups";
import { Button } from "./ui/button";
import { Hint } from "./ui/tooltip";

const sameKey = (item: RosterItem, key: RosterItemKey | null) =>
  key !== null &&
  (item._tag === "bot"
    ? key._tag === "bot" && key.botId === item.bot.id
    : key._tag === "room" && key.roomId === item.room.id);

/** The status dot a face carries: a bot's, as its card shows it, or a room that waits or is stuck. */
function dotOf(item: RosterItem, tone: LineTone): string | null {
  if (item._tag === "bot") {
    const status = cardStatus(item.bot);
    // A free bot needs no dot: its face at rest says so.
    return status === "free" ? null : statusDot[status];
  }
  return tone === "waiting" ? "bg-waiting" : tone === "blocked" ? "bg-blocked" : null;
}

interface RailFaceProps extends useRender.ComponentProps<"button"> {
  readonly item: RosterItem;
  readonly selected: boolean;
}

/**
 * A bot or room folded to its face: what needs the person, its status and
 * whether something is unread, in dots on the face, and the rest heard. A
 * bot's face opens its card over it, as its row's does (decision 0102).
 */
function RailFace({ item, selected, render, ref, ...props }: RailFaceProps) {
  const ctx = usePresentation();
  const { t } = useI18n();
  const bots = useBots();
  const line = rosterLine(item, ctx);
  const name = item._tag === "bot" ? item.bot.profile.name : item.room.name;
  const dot = dotOf(item, line.tone);
  // An idle bot's face already says it with its own light, as its row does.
  const unreadDot = item.unread && (item._tag === "room" || item.bot.state._tag !== "idle");
  const card = useBotCard(item._tag === "bot" ? item.bot.id : null);
  const own: ComponentProps<"button"> & DataAttributes = {
    className:
      "group/row pressable flex size-14 shrink-0 items-center justify-center rounded-lg hover:bg-row-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent data-selected:bg-muted",
    type: render ? undefined : "button",
    "data-slot": "roster-row",
    "data-selected": selected ? "" : undefined,
    "aria-current": selected ? "page" : undefined,
    // Which bot or room the face is, so focus can come back to it.
    "data-roster-row": rosterKeyText(rosterKeyOf(item)),
    ...cardRegion,
    ...card.focus,
    children: (
      <>
        <span
          {...card.hover}
          className="relative [--avatar-cutout:var(--sidebar)] group-hover/row:[--avatar-cutout:var(--row-hover)] group-data-selected/row:[--avatar-cutout:var(--muted)]"
        >
          {item._tag === "bot" ? (
            // The card opens over the face, growing from it.
            <span {...cardFace} className="block">
              <PrimaryBadge primary={item.bot.primary} size={40}>
                <LiveBotAvatar
                  bot={item.bot}
                  unread={item.unread}
                  lastEntry={item.lastEntry}
                  size={40}
                />
              </PrimaryBadge>
            </span>
          ) : (
            <RoomAvatar members={memberAvatarsOf(item, bots)} size={40} />
          )}
          {unreadDot && (
            <span
              aria-hidden
              className="absolute -end-0.5 -top-0.5 size-2.5 rounded-pill bg-accent ring-2 ring-(--avatar-cutout)"
            />
          )}
          {dot !== null && (
            <span
              aria-hidden
              className={cn(
                "absolute -end-0.5 -bottom-0.5 size-2.5 rounded-pill ring-2 ring-(--avatar-cutout)",
                dot,
              )}
            />
          )}
        </span>
        <span className="sr-only">
          {name}, {line.text}
          {item.unread && `, ${t("roster.unread")}`}
        </span>
      </>
    ),
  };
  return useRender({
    defaultTagName: "button",
    render,
    ref,
    props: mergeProps<"button">(own, props),
  });
}

/** ↑ and ↓ move between the faces, Home and End to the ends, as in the roster. */
function moveFocus(event: KeyboardEvent<HTMLElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const faces = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-roster-row]")];
  const index = faces.findIndex((face) => face === document.activeElement);
  if (index === -1) return;
  const next =
    event.key === "ArrowDown"
      ? faces[index + 1]
      : event.key === "ArrowUp"
        ? faces[index - 1]
        : event.key === "Home"
          ? faces[0]
          : event.key === "End"
            ? faces.at(-1)
            : undefined;
  if (next === undefined) return;
  event.preventDefault();
  next.focus();
}

interface RosterRailProps {
  readonly items: ReadonlyArray<RosterItem>;
  readonly sections: ReadonlyArray<Section> | null;
  readonly selected: RosterItemKey | null;
  readonly rowLink: (item: RosterItem) => ReactElement;
  readonly folded: FoldedSections;
  /** Opens the whole roster over the conversation, with its search. */
  readonly onSearch: () => void;
  /** The search takes focus as the rail shows: the search over the conversation was let go. */
  readonly searchFocused: boolean;
  /** The search took that focus, which is not to be taken again. */
  readonly onSearchFocused: () => void;
  readonly onNewBot: () => void;
  readonly onNewFromTemplate: () => void;
  readonly onNewRoom: () => void;
  /** The button that unfolds the roster, at the rail's top. */
  readonly expand: ReactNode;
  readonly ref?: Ref<HTMLElement>;
}

/**
 * The roster folded to its faces, beside the conversation: the button that
 * unfolds it, search and New, then a face for each bot and room the roster
 * shows, in its order, the pinned bots, the list and each open section
 * apart. Each face's name is a hint by it.
 */
export function RosterRail({
  items,
  sections,
  selected,
  rowLink,
  folded,
  onSearch,
  searchFocused,
  onSearchFocused,
  onNewBot,
  onNewFromTemplate,
  onNewRoom,
  expand,
  ref,
}: RosterRailProps) {
  const { t } = useI18n();
  const arranged = arrangeRoster(orderRoster(items), sections ?? []);
  const groups: ReadonlyArray<{ readonly key: string; readonly items: ReadonlyArray<RosterItem> }> =
    [
      { key: "pinned", items: arranged.pinned },
      { key: "main", items: arranged.main },
      ...arranged.sections.flatMap(({ section, items: rows }) =>
        folded.has(section.id) ? [] : [{ key: `section:${section.id}`, items: rows }],
      ),
    ].filter((group) => group.items.length > 0);
  return (
    <nav
      ref={ref}
      aria-label={t("roster.label")}
      tabIndex={-1}
      className="flex min-h-0 flex-1 flex-col items-center outline-none"
      onKeyDown={moveFocus}
    >
      {/*
       * The window's top row, where its controls may sit at the rail's side: narrower than they
       * are wide, the rail leaves them the row's height (any room at its side times 1000 is past
       * it), and its empty space moves the window.
       */}
      <div className="window-row flex flex-col items-center gap-1 pt-[max(--spacing(3),clamp(0px,var(--controls-start)*1000,var(--controls-height)))] pb-2">
        {expand}
        <Hint label={t("roster.search")}>
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("roster.search")}
            // Back from the search over the conversation: focus returns to the button that opened it.
            ref={(element: HTMLButtonElement | null) => {
              if (element === null || !searchFocused) return;
              element.focus();
              onSearchFocused();
            }}
            onClick={onSearch}
          >
            <SearchIcon />
          </Button>
        </Hint>
        <NewMenu
          onNewBot={onNewBot}
          onNewFromTemplate={onNewFromTemplate}
          onNewRoom={onNewRoom}
          side="inline-end"
          hinted
        />
      </div>
      {/* Too narrow for a scrollbar beside the faces: it scrolls without one. */}
      <div className="flex min-h-0 w-full flex-1 flex-col items-center gap-1 overflow-x-hidden overflow-y-auto px-2 pb-2 [scrollbar-width:none]">
        {groups.map((group, index) => (
          <Fragment key={group.key}>
            {index > 0 && <hr aria-hidden className="my-1 w-6 shrink-0 border-border" />}
            {group.items.map((item) => (
              // At once, so a bot's name shows before its card, which opens as the pointer rests.
              <Hint
                key={rosterKeyText(rosterKeyOf(item))}
                label={item._tag === "bot" ? item.bot.profile.name : item.room.name}
                instant
              >
                <RailFace item={item} selected={sameKey(item, selected)} render={rowLink(item)} />
              </Hint>
            ))}
          </Fragment>
        ))}
      </div>
    </nav>
  );
}
