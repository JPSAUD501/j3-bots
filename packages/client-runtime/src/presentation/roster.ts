// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type AppTarget,
  type Bot,
  type BotAppSummary,
  type BotId,
  type PinKey,
  type Pins,
  pinKeyText,
  type Room,
  type RosterItem,
  type RosterItemKey,
  type Section,
  type SectionId,
  type TeammatePair,
} from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";
import { type IntentResult, refusedWith } from "../intents/Actions.ts";
import { isHidden, needsOperator } from "../stores/Roster.ts";

/**
 * What the bot's Stop offers: `force` while its AI ignores a Stop
 * (`Bot.forceStop`), which a Force stop ends; `offered` while a turn runs, it
 * is at a request on a person's screen, or background work holds a change of
 * its settings, which stopping applies.
 */
export type BotStop = "hidden" | "offered" | "force";

export const botStop = (bot: Bot): BotStop => {
  if (bot.forceStop) return "force";
  const { state, onScreen, settingsHeld } = bot;
  return state._tag === "thinking" || state._tag === "working" || onScreen || settingsHeld
    ? "offered"
    : "hidden";
};

/**
 * What a room's header offers: Stop, `stopping` while the server ends the
 * room's work, which then offers nothing to press, or `force` while a
 * member's AI ignores the Stop (`Room.forceStop`).
 */
export type RoomStop = "hidden" | "offered" | "stopping" | "force";

/**
 * The room's Stop follows the work the server counts for it (`Room.work`):
 * its members' turns for it, the wakes and dispatches waiting for it, and the
 * work its turns left running in the background. An archived room has
 * nothing to stop: archiving stopped it.
 */
export const roomStop = (room: Room): RoomStop => {
  if (room.status === "archived") return "hidden";
  if (room.forceStop) return "force";
  switch (room.work) {
    case "none":
      return "hidden";
    case "running":
      return "offered";
    case "stopping":
      return "stopping";
  }
};

/**
 * Whether a room's Stop that did not take effect is said. A room archived
 * meanwhile shows so, and its archiving stopped its work.
 */
export const roomStopFailed = (result: IntentResult): boolean =>
  result._tag === "failed" && !refusedWith(result, "room-archived");

/** Which bot or room a roster item is. */
export const rosterKeyOf = (item: RosterItem): RosterItemKey =>
  item._tag === "bot"
    ? { _tag: "bot", botId: item.bot.id }
    : { _tag: "room", roomId: item.room.id };

/**
 * A bot or room as one string: what a roster row is marked with, and what the
 * shell keeps a conversation's draft and timeline under.
 */
export const rosterKeyText = (key: RosterItemKey): string =>
  key._tag === "bot" ? `bot:${key.botId}` : `room:${key.roomId}`;

/** The conversation or room a roster row opens. */
export const rosterTarget = (key: RosterItemKey): AppTarget =>
  key._tag === "bot"
    ? { _tag: "conversation", botId: key.botId }
    : { _tag: "room", roomId: key.roomId };

const isPinned = (item: RosterItem) => (item._tag === "bot" ? item.bot.pinned : item.room.pinned);

const createdAtOf = (item: RosterItem) =>
  item._tag === "bot" ? item.bot.createdAt : item.room.createdAt;

/** Newest activity first; a row with none yet after every row with some. */
const byActivity = (a: RosterItem, b: RosterItem): number => {
  if (a.lastActivityAt === null || b.lastActivityAt === null) {
    if (a.lastActivityAt === b.lastActivityAt) return 0;
    return a.lastActivityAt === null ? 1 : -1;
  }
  return DateTime.Order(b.lastActivityAt, a.lastActivityAt);
};

/** Bots before rooms, each by id, in code-unit order as the server's database sorts them. */
const byKey = (a: RosterItem, b: RosterItem): number => {
  const [x, y] = [rosterKeyText(rosterKeyOf(a)), rosterKeyText(rosterKeyOf(b))];
  return x < y ? -1 : x > y ? 1 : 0;
};

/**
 * The roster's order, the server's own, which every client lists: pinned rows
 * first, then rows that need the operator, then the most recently active,
 * then the longest there. Hidden rows keep their place in it: arranging the
 * roster (`arrangeRoster`) and searching it (`filterRoster`) set them apart.
 */
export function orderRoster(items: ReadonlyArray<RosterItem>): RosterItem[] {
  return items.toSorted(
    (a, b) =>
      Number(isPinned(b)) - Number(isPinned(a)) ||
      Number(needsOperator(b)) - Number(needsOperator(a)) ||
      byActivity(a, b) ||
      DateTime.Order(createdAtOf(a), createdAtOf(b)) ||
      byKey(a, b),
  );
}

/** A bot's roster item. */
export type BotItem = Extract<RosterItem, { readonly _tag: "bot" }>;

/** A room's roster item. */
export type RoomItem = Extract<RosterItem, { readonly _tag: "room" }>;

/** One section as the roster shows it: its bots, in the roster's order, maybe none. */
export interface RosterSectionRows {
  readonly section: Section;
  readonly items: ReadonlyArray<BotItem>;
}

/** A tile of the Pinned strip: a bot, a room or a bot app (decision 0132). */
export type PinnedTile =
  | { readonly _tag: "bot"; readonly item: BotItem }
  | { readonly _tag: "room"; readonly item: RoomItem }
  | { readonly _tag: "app"; readonly app: BotAppSummary };

/** Which pin a tile is. */
export const pinKeyOf = (tile: PinnedTile): PinKey => {
  switch (tile._tag) {
    case "bot":
      return { _tag: "bot", botId: tile.item.bot.id };
    case "room":
      return { _tag: "room", roomId: tile.item.room.id };
    case "app":
      return { _tag: "app", appId: tile.app.id };
  }
};

/**
 * The Pinned strip as a server that orders it says (`Roster.pins`), with the
 * person's apps as far as they are known: null before the library loads.
 */
export interface PinStrip {
  readonly pins: Pins;
  readonly apps: ReadonlyArray<BotAppSummary> | null;
}

/** The roster arranged as every client draws it without a search. */
export interface ArrangedRoster {
  /**
   * The Pinned strip, drawn apart above the list. From a server that orders
   * it, its bots, rooms and apps in that order; from one that does not, the
   * pinned bots, in the roster's order.
   */
  readonly pinned: ReadonlyArray<PinnedTile>;
  /**
   * Rooms and the bots in no section. From a server that does not order the
   * strip, rooms keep their own pin here, pinned ones first.
   */
  readonly main: ReadonlyArray<RosterItem>;
  /** Every section, in the operator's order, also those with no bots. */
  readonly sections: ReadonlyArray<RosterSectionRows>;
  /** Hidden bots and rooms, for the row that opens them. */
  readonly hidden: ReadonlyArray<RosterItem>;
}

/**
 * Arranges rows already in the roster's order (`orderRoster`). A hidden bot
 * or room is only among the hidden, whatever its pin or section; a pinned one
 * only in the strip; a bot whose section is not among `sections` (it was just
 * deleted) in the main list.
 *
 * With a `strip`, the strip is the server's, in its order: what it names that
 * is hidden, archived, or not here yet (an app before the library loads, a
 * bot the roster has not sent) is left out until it can be drawn. With null,
 * from an older server, only bots are pinned in the strip, and rooms keep
 * their pin at the top of the list.
 */
export function arrangeRoster(
  items: ReadonlyArray<RosterItem>,
  sections: ReadonlyArray<Section>,
  strip: PinStrip | null,
): ArrangedRoster {
  const pinned: Array<PinnedTile> = [];
  const main: Array<RosterItem> = [];
  const hidden: Array<RosterItem> = [];
  const bySection = new Map(sections.map((section) => [section.id, [] as Array<BotItem>]));
  const inStrip = new Set(strip?.pins.map(pinKeyText));
  const stripped = (item: RosterItem) =>
    strip === null
      ? item._tag === "bot" && item.bot.pinned
      : inStrip.has(rosterKeyText(rosterKeyOf(item)));
  const tiles = new Map<string, PinnedTile>();
  for (const item of items) {
    if (isHidden(item)) hidden.push(item);
    else if (stripped(item)) {
      const tile: PinnedTile = item._tag === "bot" ? { _tag: "bot", item } : { _tag: "room", item };
      if (strip === null) pinned.push(tile);
      else tiles.set(rosterKeyText(rosterKeyOf(item)), tile);
    } else if (item._tag === "room") main.push(item);
    else {
      const section = item.bot.sectionId === null ? undefined : bySection.get(item.bot.sectionId);
      if (section === undefined) main.push(item);
      else section.push(item);
    }
  }
  if (strip !== null) {
    for (const app of strip.apps ?? []) {
      if (!app.archived)
        tiles.set(pinKeyText({ _tag: "app", appId: app.id }), { _tag: "app", app });
    }
    for (const key of strip.pins) {
      const tile = tiles.get(pinKeyText(key));
      if (tile !== undefined) pinned.push(tile);
    }
  }
  return {
    pinned,
    main,
    sections: sections.map((section) => ({ section, items: bySection.get(section.id) ?? [] })),
    hidden,
  };
}

/**
 * The strip with the tile `key` moved to `to`, a place among the tiles drawn
 * (`shown`, `ArrangedRoster.pinned`), as `pins.arrange` takes it. What the
 * strip holds but does not draw (an app before the library loads) keeps its
 * place: the drawn tiles take the places the drawn ones had, in their new
 * order. `pins` may be newer than what was drawn, when another change came
 * first: a tile it no longer holds stays out, and one it gained keeps its place.
 */
export function movePin(pins: Pins, shown: ReadonlyArray<PinKey>, key: PinKey, to: number): Pins {
  const text = pinKeyText(key);
  const held = new Set(pins.map(pinKeyText));
  const drawnNow = shown.filter((each) => held.has(pinKeyText(each)));
  const order = drawnNow.filter((each) => pinKeyText(each) !== text);
  if (order.length === drawnNow.length) return pins;
  order.splice(Math.max(0, Math.min(to, order.length)), 0, key);
  const drawn = new Set(drawnNow.map(pinKeyText));
  let next = 0;
  return pins.map((each) => (drawn.has(pinKeyText(each)) ? (order[next++] ?? each) : each));
}

/**
 * The rows of an arranged roster in the order they are drawn, as the keys
 * that move between conversations walk them: the hidden rows and the bots in a
 * section `folded` says is folded are not drawn, and an app is no conversation.
 */
export const arrangedOrder = (
  arranged: ArrangedRoster,
  folded: (sectionId: SectionId) => boolean,
): ReadonlyArray<RosterItem> => [
  ...arranged.pinned.flatMap((tile) => (tile._tag === "app" ? [] : [tile.item])),
  ...arranged.main,
  ...arranged.sections.flatMap(({ section, items }) => (folded(section.id) ? [] : items)),
];

const fold = (s: string) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();

/**
 * The rows to show for a search. Without a query, hidden bots and rooms stay
 * out of the roster; a query finds them too.
 */
export function filterRoster(items: ReadonlyArray<RosterItem>, query: string): RosterItem[] {
  const q = fold(query.trim());
  if (q === "") return items.filter((item) => !isHidden(item));
  return items.filter((item) => {
    const names =
      item._tag === "bot" ? [item.bot.profile.name, item.bot.profile.title] : [item.room.name];
    return names.some((n) => fold(n).includes(q));
  });
}

/** How many of a room's members its header draws before it counts the rest. */
const HEADER_FACES = 3;

/**
 * A room's members as its header draws them: the first three, overlapped,
 * then how many more it has ("+2"), or 0 when it shows them all.
 */
export function memberStack<A>(members: ReadonlyArray<A>): {
  readonly shown: ReadonlyArray<A>;
  readonly more: number;
} {
  return {
    shown: members.slice(0, HEADER_FACES),
    more: Math.max(0, members.length - HEADER_FACES),
  };
}

/** The bots of a roster, by id. */
const botsOf = (items: ReadonlyArray<RosterItem>): ReadonlyMap<BotId, Bot> =>
  new Map(items.flatMap((item) => (item._tag === "bot" ? [[item.bot.id, item.bot] as const] : [])));

/**
 * The pairs the "Between bots" section lists behind the scenes, where every
 * conversation the operator is not in lives, latest first as `pairs` are:
 * those whose two bots still exist, behind the scenes or not. A deleted
 * bot's pair leaves it; the other bot's details still reach it
 * (`teammatesOf`).
 */
export function betweenBots(
  pairs: ReadonlyArray<TeammatePair>,
  items: ReadonlyArray<RosterItem>,
): ReadonlyArray<TeammatePair> {
  const bots = botsOf(items);
  return pairs.filter(({ botIds: [low, high] }) => bots.has(low) && bots.has(high));
}

/**
 * The pairs to show for a search: those where either bot's name or title
 * matches, as `filterRoster` finds the bot.
 * Like `filterRoster`, a query finds a hidden bot's pairs too; a deleted
 * bot's are only in the other bot's details.
 */
export function filterPairs(
  pairs: ReadonlyArray<TeammatePair>,
  items: ReadonlyArray<RosterItem>,
  query: string,
): ReadonlyArray<TeammatePair> {
  const q = fold(query.trim());
  if (q === "") return betweenBots(pairs, items);
  const bots = botsOf(items);
  return pairs.filter(({ botIds }) => {
    const found = botIds.map((id) => bots.get(id));
    return (
      found.every((bot) => bot !== undefined) &&
      found.some(
        (bot) =>
          bot !== undefined &&
          [bot.profile.name, bot.profile.title].some((name) => fold(name).includes(q)),
      )
    );
  });
}

/**
 * A message's text as one line, for a row's preview: code blocks left out
 * and every run of white space one space.
 */
export const firstLine = (text: string): string =>
  text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\s+/g, " ")
    .trim();
