// SPDX-License-Identifier: AGPL-3.0-or-later
import type {
  EntryId,
  EntryTarget,
  PairBotIds,
  Pins,
  RosterItem,
  RosterItemKey,
  Section,
  SectionId,
  TeammatePair,
} from "@j3-bots/contracts";
import {
  BotIcon,
  FileInputIcon,
  PlusIcon,
  SearchIcon,
  SearchXIcon,
  UsersIcon,
  XIcon,
} from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  type Ref,
} from "react";
import {
  arrangeRoster,
  movePin,
  pinKeyOf,
  type PinStrip,
  ARRIVAL_LENGTH,
  arrivalsSettled,
  betweenBots,
  type BotItem,
  filterPairs,
  filterRoster,
  noArrivals,
  orderRoster,
  ROOM_MEMBERS,
  rosterArrivals,
  rosterKeyOf,
  rosterKeyText,
} from "@j3-bots/client-runtime/presentation";
import { type SearchMessages, useMessageSearch } from "@j3-bots/client-runtime/react";
import { stage } from "@j3-bots/design-tokens";
import { useBots, useI18n } from "../app/context";
import { coarsePointer } from "../lib/coarsePointer";
import type { PairIntents } from "./PairHeader";
import { onceUncovered, useKeptFocus } from "./keptFocus";
import { MessageHits } from "./MessageHits";
import { PageStack, useFocusOnPage } from "./PageStack";
import { BetweenBots } from "./PairRow";
import { ReorderList, ReorderRow } from "./ReorderList";
import {
  type FoldedSections,
  Backstage,
  BackstageRow,
  memberAvatarsOf,
  PinnedStrip,
  type PinnedApps,
  SectionBlock,
} from "./RosterGroups";
import {
  RosterItemRows,
  type RosterIntents,
  type RosterMenuContext,
  type RosterQuestion,
  RosterQuestionDialog,
  WithMenu,
} from "./RosterMenu";
import { RosterRow } from "./RosterRow";
import { useTeamDrag } from "./teamDrag/TeamDrag";
import { Button } from "./ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "./ui/menu";
import { Hint } from "./ui/tooltip";
import { Icon } from "./ui/icon";
import { EmptyState } from "./ui/empty";

const sameKey = (item: RosterItem, key: RosterItemKey | null) =>
  key !== null &&
  (item._tag === "bot"
    ? key._tag === "bot" && key.botId === item.bot.id
    : key._tag === "room" && key.roomId === item.room.id);

/**
 * Who is new to the roster and comes in with an entrance (`rosterArrivals`),
 * until they are in.
 */
function useArrivals(items: ReadonlyArray<RosterItem>): ReadonlySet<string> {
  const [arrivals, setArrivals] = useState(noArrivals);
  const now = rosterArrivals(
    arrivals,
    items.map((item) => rosterKeyText(rosterKeyOf(item))),
    stage.burst,
  );
  if (now !== arrivals) setArrivals(now);
  const { entering } = now;
  useEffect(() => {
    if (entering.size === 0) return;
    const settled = window.setTimeout(() => setArrivals(arrivalsSettled), ARRIVAL_LENGTH);
    return () => window.clearTimeout(settled);
  }, [entering]);
  return entering;
}

/**
 * Where focus goes in a roster with no row to take it: behind the scenes, the
 * way back; elsewhere its search, except where that raises a keyboard.
 */
const withoutRows = (roster: HTMLElement) =>
  roster.querySelector<HTMLElement>("[data-roster-back]") ??
  (coarsePointer() ? null : roster.querySelector<HTMLElement>("[data-roster-search]")) ??
  roster;

/**
 * Arrow keys move from the search field into the rows and between them; Home
 * and End jump to the ends of the list. Up from the first row returns to search.
 * Only unmodified keys: `Alt+↑` and `Alt+↓` belong to the shell, which moves
 * between conversations with them.
 */
function moveFocus(event: KeyboardEvent<HTMLElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-roster-row]")];
  const search = event.currentTarget.querySelector<HTMLElement>("[data-roster-search]");
  const inSearch = search !== null && document.activeElement === search;
  const index = inSearch ? -1 : rows.findIndex((row) => row === document.activeElement);
  if (!inSearch && index === -1) return;
  const next =
    event.key === "ArrowDown"
      ? rows[index + 1]
      : event.key === "ArrowUp"
        ? index === 0
          ? search
          : rows[index - 1]
        : // In the search field, Home and End move the caret.
          inSearch
          ? undefined
          : event.key === "Home"
            ? rows[0]
            : event.key === "End"
              ? rows.at(-1)
              : undefined;
  if (next === undefined || next === null) return;
  event.preventDefault();
  next.focus();
}

interface RosterProps {
  readonly items: ReadonlyArray<RosterItem>;
  /** Null until the roster loads. */
  readonly sections: ReadonlyArray<Section> | null;
  readonly selected: RosterItemKey | null;
  /** The link a row navigates with, such as a router link to its conversation. */
  readonly rowLink: (item: RosterItem) => ReactElement;
  /** Every pair of bots that wrote each other, latest first. */
  readonly pairs: ReadonlyArray<TeammatePair>;
  /** The teammate conversation open now, if one is. */
  readonly selectedPair: PairBotIds | null;
  readonly pairLink: (botIds: PairBotIds) => ReactElement;
  readonly pairIntents: PairIntents;
  readonly onNewBot: () => void;
  readonly onNewFromTemplate: () => void;
  readonly onNewRoom: () => void;
  readonly intents: RosterIntents;
  /**
   * The Pinned strip's order and the apps it may show; null from a server
   * that does not order it, where the pinned bots keep the roster's order.
   */
  readonly strip: PinStrip | null;
  readonly pinned: PinnedApps & {
    /** Gives the strip the order the person dragged or moved a tile to, from the strip it is given. */
    readonly arrange: (arrange: (pins: Pins) => Pins) => void;
  };
  /** The sections folded on this device: the shell's, since its keys skip what they hide. */
  readonly folded: FoldedSections;
  /** The button that folds the roster to its faces, at the end of its top row; none on a phone. */
  readonly collapse?: ReactNode;
  /**
   * One page of the messages a search finds; null from a server that does
   * not search messages, where a search finds names alone.
   */
  readonly searchMessages: SearchMessages | null;
  /** Opens a message a search found, in its conversation. */
  readonly onOpenMessage: (target: EntryTarget, entryId: EntryId) => void;
  /** The search takes focus as the roster shows: it opened from the rail's search. */
  readonly searchFirst?: boolean;
  /**
   * The roster's landmark. It takes focus only from code, where neither a row
   * nor the search should: see `Shell`.
   */
  readonly ref?: Ref<HTMLElement>;
}

/**
 * Answers: who do I have, who needs me, what is each of them doing. Without
 * a search it draws the pinned bots apart, then the rooms and the bots in no
 * section, then each section, then a row that opens what is behind the
 * scenes: the hidden bots and rooms, and the pairs of bots that wrote each
 * other ("Between bots"). A search lists every match, hidden ones included,
 * as one list, then the pairs either of whose bots matches, then the
 * messages whose words match, by conversation (`MessageHits`).
 */
export function Roster({
  items,
  sections,
  selected,
  rowLink,
  pairs,
  selectedPair,
  pairLink,
  pairIntents,
  onNewBot,
  onNewFromTemplate,
  onNewRoom,
  intents,
  strip,
  pinned,
  folded,
  searchMessages,
  onOpenMessage,
  collapse,
  searchFirst = false,
  ref,
}: RosterProps) {
  const { t } = useI18n();
  const bots = useBots();
  const [query, setQuery] = useState("");
  const [showBackstage, setShowBackstage] = useState(false);
  const [question, setQuestion] = useState<RosterQuestion | null>(null);
  /** The section whose name is being typed, and what was typed so far. */
  const [naming, setNaming] = useState<{
    readonly id: SectionId;
    readonly typed: string | null;
  } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  // The rows' faces: a row that rises makes its bot hop, and a drag turns their eyes.
  const { faces, teams, arriving } = useTeamDrag();
  const entering = useArrivals(items);
  useKeptFocus(scroller, withoutRows);

  const searching = query.trim() !== "";
  // A search from behind the scenes finds in every list, so it is neither under nor over them.
  const page = !showBackstage ? "list" : searching ? "found" : "backstage";
  useFocusOnPage(
    showBackstage ? "backstage" : "list",
    scroller,
    () =>
      scroller.current?.querySelector<HTMLElement>("[data-roster-back]") ??
      scroller.current?.closest("nav"),
  );
  const messages = useMessageSearch(searchMessages, query);
  const ordered = orderRoster(items);
  const arranged = arrangeRoster(ordered, sections ?? [], strip);
  const backstagePairs = betweenBots(pairs, items);
  const menu: RosterMenuContext = {
    intents,
    sections,
    primary:
      items.find((item): item is BotItem => item._tag === "bot" && item.bot.primary)?.bot ?? null,
    ask: setQuestion,
    // Once the menu it was made from has closed: until then the menu takes focus from the name.
    nameSection: ({ id, made }) =>
      onceUncovered(() => {
        setNaming({ id, typed: null });
        void made.then((as) => {
          if (as === id) return;
          setNaming((now) => (now?.id !== id ? now : as === null ? null : { ...now, id: as }));
        });
      }),
  };

  const row = (item: RosterItem) => {
    const key = rosterKeyText(rosterKeyOf(item));
    const name = item._tag === "bot" ? item.bot.profile.name : item.room.name;
    // A room a bot was carried into arrives through the faces flying into it: no entrance of its own.
    const carried = arriving?.key === key ? arriving.faces : undefined;
    const enters = entering.has(key) && carried === undefined;
    return (
      <ReorderRow key={key} rowKey={key} entering={enters}>
        <WithMenu
          rows={<RosterItemRows item={item} menu={menu} />}
          label={t("roster.menu", { name })}
          className=""
          buttonClassName="top-1/2 right-2 -translate-y-1/2"
        >
          <RosterRow
            item={item}
            withMenu
            avatarRef={faces.ref(key)}
            entrance={enters}
            arrivingFaces={carried}
            selected={sameKey(item, selected)}
            render={rowLink(item)}
            memberAvatars={memberAvatarsOf(item, bots)}
          />
        </WithMenu>
      </ReorderRow>
    );
  };

  /** One run of rows that travel together as their order changes. */
  const list = (rows: ReadonlyArray<RosterItem>, view: string) => (
    <ReorderList
      view={{ keys: rows.map((item) => rosterKeyText(rosterKeyOf(item))), query: view }}
      roster={{ scroller, onRise: (key) => faces.hop(key) }}
    >
      {rows.map(row)}
    </ReorderList>
  );

  let body: ReactNode;
  if (showBackstage && !searching) {
    body = (
      <Backstage
        items={arranged.hidden}
        between={
          backstagePairs.length === 0 ? null : (
            <BetweenBots
              pairs={backstagePairs}
              selected={selectedPair}
              pairLink={pairLink}
              intents={pairIntents}
            />
          )
        }
        selected={selected}
        rowLink={rowLink}
        onBack={() => setShowBackstage(false)}
        onBringBack={(item) =>
          item._tag === "bot"
            ? intents.placeBot(item.bot.id, { hidden: false })
            : intents.placeRoom(item.room.id, { hidden: false })
        }
      />
    );
  } else if (searching) {
    const rows = orderRoster(filterRoster(items, query));
    const found = filterPairs(pairs, items, query);
    const { view } = messages;
    const noMessages = view._tag === "none" || (view._tag === "found" && view.groups.length === 0);
    body =
      rows.length === 0 && found.length === 0 && noMessages ? (
        <RosterEmpty query={query.trim()} onNewBot={onNewBot} />
      ) : (
        <>
          {rows.length > 0 && list(rows, query.trim())}
          <BetweenBots
            pairs={found}
            selected={selectedPair}
            pairLink={pairLink}
            intents={pairIntents}
          />
          <MessageHits
            view={view}
            onOpen={onOpenMessage}
            onMore={messages.loadMore}
            onRetry={messages.retry}
          />
        </>
      );
  } else if (items.length === 0) {
    body = <RosterEmpty query="" onNewBot={onNewBot} />;
  } else {
    body = (
      <>
        {arranged.pinned.length > 0 && (
          <PinnedStrip
            tiles={arranged.pinned}
            selected={selected}
            rowLink={rowLink}
            menu={menu}
            actions={{
              ...pinned,
              move:
                strip === null
                  ? null
                  : (key, to) => {
                      const shown = arranged.pinned.map(pinKeyOf);
                      pinned.arrange((pins) => movePin(pins, shown, key, to));
                    },
            }}
          />
        )}
        {arranged.main.length > 0 && list(arranged.main, "")}
        {arranged.sections.map(({ section, items: rows }, index) => (
          <SectionBlock
            key={section.id}
            section={section}
            index={index}
            sections={sections ?? []}
            unread={rows.some((item) => item.unread)}
            folded={folded.has(section.id)}
            onFold={(fold) => folded.set(section.id, fold)}
            naming={naming?.id === section.id ? naming : null}
            onType={(typed) => setNaming({ id: section.id, typed })}
            onRename={(name) => {
              setNaming(null);
              if (name !== null && name !== section.name) {
                intents.updateSection(section.id, { name });
              }
            }}
            onStartRename={() => setNaming({ id: section.id, typed: null })}
            menu={menu}
          >
            {rows.length > 0 ? list(rows, `section:${section.id}`) : null}
          </SectionBlock>
        ))}
        {arranged.hidden.length + backstagePairs.length > 0 && (
          <BackstageRow
            items={arranged.hidden}
            pairs={backstagePairs.length}
            onOpen={() => setShowBackstage(true)}
          />
        )}
      </>
    );
  }

  return (
    <nav
      ref={ref}
      aria-label={t("roster.label")}
      tabIndex={-1}
      className="flex min-h-0 flex-1 flex-col outline-none"
      onKeyDown={moveFocus}
    >
      {/* A phone shows the roster alone, so it is titled; beside a conversation it needs no title. */}
      <h1 className="display-type window-row hidden window-px-5 pt-4 pb-1 text-3xl @max-tablet:block">
        {t("roster.label")}
      </h1>
      {/* Beside a conversation, its top row: the window's controls may share it. */}
      <div className="flex items-center gap-2 px-2 pt-3 pb-2 @max-tablet:pt-2 @tablet:window-row @tablet:window-px-2">
        <label className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-md bg-muted px-3 text-muted-foreground transition-colors duration-(--duration-fast) ease-out focus-within:outline-2 focus-within:outline-accent hover:bg-muted-strong focus-within:hover:bg-muted pointer-coarse:h-(--layout-touch-target)">
          <Icon icon={SearchIcon} />
          <input
            type="search"
            data-roster-search=""
            // Only when the person pressed the rail's search, which this field takes the place of.
            autoFocus={searchFirst}
            value={query}
            onChange={(e) => setQuery(e.currentTarget.value)}
            placeholder={t("roster.search")}
            aria-label={t("roster.search")}
            className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
          />
          {query !== "" && (
            <button
              type="button"
              aria-label={t("roster.search.clear")}
              onClick={() => setQuery("")}
              className="pressable-round -me-1.5 flex size-6 shrink-0 pointer-coarse:-me-3 pointer-coarse:size-11 cursor-pointer items-center justify-center rounded-pill hover:bg-muted-strong hover:text-foreground focus-visible:outline-2 focus-visible:outline-accent"
            >
              <Icon icon={XIcon} size="sm" />
            </button>
          )}
        </label>
        <NewMenu
          onNewBot={onNewBot}
          onNewFromTemplate={onNewFromTemplate}
          onNewRoom={onNewRoom}
          side="bottom"
        />
        {collapse}
      </div>
      {/* The lists keep their own place as rows move (`ReorderList`), so the browser's anchoring stays out. */}
      <PageStack
        path={page === "backstage" ? ["list", page] : [page]}
        pageRef={scroller}
        className="overflow-y-auto px-2 pb-2 [overflow-anchor:none]"
        attributes={{
          "data-roster-scroll": "",
          // A bot's row picked up and dropped on another puts them together (`TeamDrag`).
          "data-team-drag": teams === null ? undefined : "",
        }}
      >
        {body}
      </PageStack>
      <RosterQuestionDialog
        question={question}
        onClose={() => setQuestion(null)}
        intents={intents}
        primary={menu.primary}
      />
    </nav>
  );
}

/**
 * What the roster says when it has no row to show: no bot yet, with the way
 * to make one, or nothing matching the search.
 */
function RosterEmpty({ query, onNewBot }: { query: string; onNewBot: () => void }) {
  const { t } = useI18n();
  return query === "" ? (
    <EmptyState
      icon={BotIcon}
      title={t("roster.empty")}
      body={t("roster.empty.body")}
      action={
        <Button variant="primary" onClick={onNewBot}>
          {t("roster.newBot")}
        </Button>
      }
    />
  ) : (
    <EmptyState icon={SearchXIcon} title={t("roster.noMatch", { query })} />
  );
}

/** New: a bot, a bot from a template, or a room, from the roster's top row or its rail. */
export function NewMenu({
  onNewBot,
  onNewFromTemplate,
  onNewRoom,
  side,
  hinted = false,
}: {
  readonly onNewBot: () => void;
  readonly onNewFromTemplate: () => void;
  readonly onNewRoom: () => void;
  /** Under the button beside the search; beside the rail's. */
  readonly side: "bottom" | "inline-end";
  /** Its name shows by it, as on the rail, where no search field says what is around it. */
  readonly hinted?: boolean;
}) {
  const { t } = useI18n();
  const bots = useBots();
  const trigger = (
    <MenuTrigger render={<Button variant="ghost" size="icon" aria-label={t("roster.new")} />}>
      <Icon icon={PlusIcon} />
    </MenuTrigger>
  );
  return (
    <Menu>
      {hinted ? <Hint label={t("roster.new")}>{trigger}</Hint> : trigger}
      <MenuPopup side={side} align={side === "bottom" ? "end" : "start"}>
        <MenuItem onClick={onNewBot} icon={<Icon icon={BotIcon} />}>
          {t("roster.newBot")}
        </MenuItem>
        <MenuItem onClick={onNewFromTemplate} icon={<Icon icon={FileInputIcon} />}>
          {t("roster.newFromTemplate")}
        </MenuItem>
        {/* A room needs two bots: with fewer, the row says so and makes a bot instead. */}
        {bots.size >= ROOM_MEMBERS.min ? (
          <MenuItem onClick={onNewRoom} icon={<Icon icon={UsersIcon} />}>
            {t("roster.newRoom")}
          </MenuItem>
        ) : (
          <MenuItem
            onClick={onNewBot}
            icon={<Icon icon={UsersIcon} />}
            hint={t("roster.newRoom.needsBots")}
          >
            {t("roster.newRoom")}
          </MenuItem>
        )}
      </MenuPopup>
    </Menu>
  );
}
