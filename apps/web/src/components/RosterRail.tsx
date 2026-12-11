// SPDX-License-Identifier: AGPL-3.0-or-later
import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import type {
  BotAppId,
  BotAppSummary,
  RosterItem,
  RosterItemKey,
  Section,
} from "@j3-bots/contracts";
import {
  arrangeRoster,
  formationPhase,
  type PinStrip,
  orderRoster,
  rosterKeyOf,
  rosterKeyText,
} from "@j3-bots/client-runtime/presentation";
import {
  type CardStatus,
  cardStatus,
  type LineTone,
  rosterLine,
} from "@j3-bots/client-runtime/wording";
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
import type { DataAttributes } from "../lib/dataAttributes";
import { RoomAvatar } from "./avatar/RoomAvatar";
import { LiveBotAvatar } from "./avatar/mood";
import { AvatarMarks } from "./avatar/AvatarMarks";
import { cardFace, cardRegion, useBotCard } from "./BotCard";
import { NewMenu } from "./Roster";
import { FormationPicture, useArrivingFaces, useTeamDrag } from "./teamDrag/TeamDrag";
import { type FoldedSections, memberAvatarsOf } from "./RosterGroups";
import { Button } from "./ui/button";
import { Hint } from "./ui/tooltip";
import { AppTile } from "./apps/parts";
import { Icon } from "./ui/icon";

const sameKey = (item: RosterItem, key: RosterItemKey | null) =>
  key !== null &&
  (item._tag === "bot"
    ? key._tag === "bot" && key.botId === item.bot.id
    : key._tag === "room" && key.roomId === item.room.id);

/** The status dot a face carries: a bot's, as its card shows it, or a room that waits or is stuck. */
function dotOf(item: RosterItem, tone: LineTone): CardStatus | null {
  if (item._tag === "bot") {
    const status = cardStatus(item.bot);
    // A free bot needs no dot: its face at rest says so.
    return status === "free" ? null : status;
  }
  return tone === "waiting" ? "waiting" : tone === "blocked" ? "stuck" : null;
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
  const { faces } = useTeamDrag();
  const key = rosterKeyText(rosterKeyOf(item));
  const arriving = useArrivingFaces(key);
  const line = rosterLine(item, ctx);
  const name = item._tag === "bot" ? item.bot.profile.name : item.room.name;
  const dot = dotOf(item, line.tone);
  // An idle bot's face already says it with its own light, as its row does.
  const unreadDot = item.unread && (item._tag === "room" || item.bot.state._tag !== "idle");
  const card = useBotCard(item._tag === "bot" ? item.bot.id : null);
  // A room the operator formed shows how its team builds, as its row does.
  const phase =
    item._tag === "room" ? formationPhase(item.room, (id) => bots.get(id)?.state) : null;
  const own: ComponentProps<"button"> & DataAttributes = {
    className:
      "group/row pressable flex size-14 shrink-0 items-center justify-center rounded-lg hover:bg-row-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent data-selected:bg-muted",
    type: render ? undefined : "button",
    "data-slot": "roster-row",
    "data-selected": selected ? "" : undefined,
    "aria-current": selected ? "page" : undefined,
    // Which bot or room the face is, so focus can come back to it.
    "data-roster-row": key,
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
              <AvatarMarks primary={item.bot.primary} status={dot} size={40}>
                <LiveBotAvatar
                  bot={item.bot}
                  unread={item.unread}
                  lastEntry={item.lastEntry}
                  size={40}
                  ref={faces.ref(key)}
                />
              </AvatarMarks>
            </span>
          ) : (
            <AvatarMarks status={dot} size={40}>
              {phase === null ? (
                <RoomAvatar
                  members={memberAvatarsOf(item, bots)}
                  size={40}
                  {...(arriving === undefined ? {} : { hidden: arriving })}
                />
              ) : (
                <FormationPicture.Component
                  members={memberAvatarsOf(item, bots)}
                  phase={phase}
                  size={40}
                  {...(arriving === undefined ? {} : { hidden: arriving })}
                />
              )}
            </AvatarMarks>
          )}
          {unreadDot && (
            <span
              aria-hidden
              className="absolute -end-0.5 -top-0.5 size-2.5 rounded-pill bg-accent ring-2 ring-(--avatar-cutout)"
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

/** A face on the rail: a bot's or a room's, or a pinned app's mark. */
type RailEntry =
  | { readonly _tag: "item"; readonly item: RosterItem }
  | { readonly _tag: "app"; readonly app: BotAppSummary };

interface RailAppProps extends useRender.ComponentProps<"a"> {
  readonly app: BotAppSummary;
  readonly selected: boolean;
}

/** A pinned app on the rail: its mark, which opens it. */
function RailApp({ app, selected, render, ...props }: RailAppProps) {
  const own: ComponentProps<"a"> & DataAttributes = {
    "aria-label": app.name,
    "aria-current": selected ? "page" : undefined,
    "data-selected": selected ? "" : undefined,
    className:
      "pressable flex size-11 shrink-0 items-center justify-center rounded-lg hover:bg-row-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent data-selected:bg-muted",
    children: <AppTile app={app} size={32} />,
  };
  return useRender({ defaultTagName: "a", render, props: mergeProps<"a">(own, props) });
}

interface RosterRailProps {
  readonly items: ReadonlyArray<RosterItem>;
  readonly sections: ReadonlyArray<Section> | null;
  readonly selected: RosterItemKey | null;
  readonly rowLink: (item: RosterItem) => ReactElement;
  readonly folded: FoldedSections;
  /** The Pinned strip's order and its apps, as the roster's (`Roster`). */
  readonly strip: PinStrip | null;
  /** The element an app's face renders as, and the app open on its own screen. */
  readonly appLink: (appId: BotAppId) => ReactElement;
  readonly selectedApp: BotAppId | null;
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
  strip,
  appLink,
  selectedApp,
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
  const { teams } = useTeamDrag();
  const arranged = arrangeRoster(orderRoster(items), sections ?? [], strip);
  const rows = (list: ReadonlyArray<RosterItem>): ReadonlyArray<RailEntry> =>
    list.map((item) => ({ _tag: "item", item }));
  const groups: ReadonlyArray<{ readonly key: string; readonly items: ReadonlyArray<RailEntry> }> =
    [
      {
        key: "pinned",
        items: arranged.pinned.map((tile): RailEntry =>
          tile._tag === "app" ? { _tag: "app", app: tile.app } : { _tag: "item", item: tile.item },
        ),
      },
      { key: "main", items: rows(arranged.main) },
      ...arranged.sections.flatMap(({ section, items: list }) =>
        folded.has(section.id) ? [] : [{ key: `section:${section.id}`, items: rows(list) }],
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
            <Icon icon={SearchIcon} />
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
      <div
        data-roster-rail=""
        data-roster-scroll=""
        className="flex min-h-0 w-full flex-1 flex-col items-center gap-1 overflow-x-hidden overflow-y-auto px-2 pb-2 [scrollbar-width:none]"
        // A bot's face picked up and dropped on another puts them together (`TeamDrag`).
        data-team-drag={teams === null ? undefined : ""}
      >
        {groups.map((group, index) => (
          <Fragment key={group.key}>
            {index > 0 && <hr aria-hidden className="my-1 w-6 shrink-0 border-border" />}
            {group.items.map((entry) =>
              entry._tag === "app" ? (
                <Hint key={entry.app.id} label={entry.app.name} instant>
                  <RailApp
                    app={entry.app}
                    selected={entry.app.id === selectedApp}
                    render={appLink(entry.app.id)}
                  />
                </Hint>
              ) : (
                // At once, so a bot's name shows before its card, which opens as the pointer rests.
                <Hint
                  key={rosterKeyText(rosterKeyOf(entry.item))}
                  label={
                    entry.item._tag === "bot" ? entry.item.bot.profile.name : entry.item.room.name
                  }
                  instant
                >
                  <RailFace
                    item={entry.item}
                    selected={sameKey(entry.item, selected)}
                    render={rowLink(entry.item)}
                  />
                </Hint>
              ),
            )}
          </Fragment>
        ))}
      </div>
    </nav>
  );
}
