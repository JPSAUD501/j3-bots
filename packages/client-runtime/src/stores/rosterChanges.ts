// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type Bot,
  type BotAppId,
  type BotId,
  type EntryOrder,
  type EntryPreview,
  type EntryTarget,
  MAX_PINS,
  type PinKey,
  pinKeyText,
  type Pins,
  type PinsVersion,
  type Room,
  type RoomId,
  type RosterItem,
  type Section,
  type SectionId,
} from "@j3-bots/contracts";
import type * as DateTime from "effect/DateTime";
import { ROOM_MEMBERS } from "../presentation/roomForm.ts";
import { botStop, roomStop } from "../presentation/stopping.ts";
import { having, mapped } from "./changed.ts";
import { mapReady, type Synced } from "./synced.ts";

// What each change the person makes to the roster does to it, as the server
// will: what `Roster` draws before the server answers. Every function here is
// a `Change.apply` (`pending.ts`), so it does nothing the second time and then
// returns the roster it was given.

/** The roster, as one value, so a change to a row and to the Pinned strip shows in one step. */
export interface RosterView {
  readonly items: Synced<ReadonlyArray<RosterItem>>;
  /** The sections, in the operator's order; null from a server that has none. */
  readonly sections: ReadonlyArray<Section> | null;
  /** The Pinned strip with its version, which an arrangement names; null from a server that does not order it. */
  readonly strip: Strip | null;
}

export interface Strip {
  readonly pins: Pins;
  readonly version: PinsVersion;
}

/** Where a bot sits in the roster. Fields left out keep their value. */
export interface BotPlacement {
  readonly pinned?: boolean;
  readonly hidden?: boolean;
  /** True makes this bot the primary one, and the one before it not. */
  readonly primary?: true;
  /** A section, or null for none. Only for a server that has sections. */
  readonly sectionId?: SectionId | null;
}

/**
 * What `updateRoom` changes. Fields left out keep their value. An archived
 * room takes only `pinned`, `hidden` and `archived: false`, which may come
 * with members.
 */
export interface RoomChanges {
  readonly name?: string;
  readonly members?: ReadonlyArray<BotId>;
  /** A room keeps its own pin, at the top of the roster's list. */
  readonly pinned?: boolean;
  /** Whether it is among the hidden conversations: the operator's choice, which no bot changes. */
  readonly hidden?: boolean;
  readonly archived?: boolean;
}

/** What `updateSection` changes. Fields left out keep their value. */
export interface SectionChanges {
  readonly name?: string;
  /** Moves the section before this one, or after every other with null. */
  readonly before?: SectionId | null;
}

type BotItem = Extract<RosterItem, { readonly _tag: "bot" }>;
type RoomItem = Extract<RosterItem, { readonly _tag: "room" }>;

const withItems = (
  view: RosterView,
  next: (items: ReadonlyArray<RosterItem>) => ReadonlyArray<RosterItem>,
): RosterView => {
  const items = mapReady(view.items, next);
  return items === view.items ? view : { ...view, items };
};

const withBots = (view: RosterView, next: (item: BotItem) => BotItem) =>
  withItems(view, (items) => mapped(items, (item) => (item._tag === "bot" ? next(item) : item)));

const withRoom = (view: RosterView, roomId: RoomId, next: (item: RoomItem) => RoomItem) =>
  withItems(view, (items) =>
    mapped(items, (item) => (item._tag === "room" && item.room.id === roomId ? next(item) : item)),
  );

const withPins = (view: RosterView, next: (pins: Pins) => Pins): RosterView => {
  if (view.strip === null) return view;
  const pins = next(view.strip.pins);
  return pins === view.strip.pins ? view : { ...view, strip: { ...view.strip, pins } };
};

/** Pins `key` after the others, or takes it off the strip. */
const withPin = (view: RosterView, key: PinKey, pinned: boolean) =>
  withPins(view, (pins) => {
    const text = pinKeyText(key);
    if (pins.some((pin) => pinKeyText(pin) === text) === pinned) return pins;
    return pinned ? [...pins, key] : pins.filter((pin) => pinKeyText(pin) !== text);
  });

/** Whether the strip has a place for `key`: a full one refuses the pin. */
const hasPlace = ({ strip }: RosterView, key: PinKey) =>
  strip === null ||
  strip.pins.length < MAX_PINS ||
  strip.pins.some((pin) => pinKeyText(pin) === pinKeyText(key));

/**
 * What placing something that is `hidden` leaves of its pin: what is hidden
 * is never pinned, whatever was asked. Undefined keeps it.
 */
const pinAfter = (view: RosterView, key: PinKey, hidden: boolean, pinned: boolean | undefined) => {
  if (hidden) return false;
  return pinned === true && !hasPlace(view, key) ? undefined : pinned;
};

const findItem = <I extends RosterItem>(view: RosterView, is: (item: RosterItem) => item is I) =>
  view.items._tag === "loading" ? undefined : view.items.value.find(is);

/** Pins, hides, makes primary or moves the bot between sections. */
export const placeBot =
  (botId: BotId, placement: BotPlacement) =>
  (view: RosterView): RosterView => {
    const found = findItem(
      view,
      (item): item is BotItem => item._tag === "bot" && item.bot.id === botId,
    );
    if (found === undefined) return view;
    const key: PinKey = { _tag: "bot", botId };
    const hidden = placement.hidden ?? found.bot.hidden;
    const pinned = pinAfter(view, key, hidden, placement.pinned);
    const placed = withBots(view, (item) => {
      if (item.bot.id !== botId) {
        return placement.primary === true && item.bot.primary
          ? { ...item, bot: { ...item.bot, primary: false } }
          : item;
      }
      const bot = having(item.bot, {
        hidden,
        ...(pinned === undefined ? {} : { pinned }),
        ...(placement.primary === undefined ? {} : { primary: placement.primary }),
        ...(placement.sectionId === undefined ? {} : { sectionId: placement.sectionId }),
      });
      return bot === item.bot ? item : { ...item, bot };
    });
    return pinned === undefined ? placed : withPin(placed, key, pinned);
  };

const withBot = (view: RosterView, botId: BotId, next: (bot: Bot) => Bot) =>
  withBots(view, (item) => {
    if (item.bot.id !== botId) return item;
    const bot = next(item.bot);
    return bot === item.bot ? item : { ...item, bot };
  });

/** Lets the bot use J3 Bots' browser, or no longer. */
export const allowBrowser =
  (botId: BotId, browser: boolean) =>
  (view: RosterView): RosterView =>
    withBot(view, botId, (bot) => having(bot, { browser }));

/** Shows the bot as stopping while it has work to stop; by `force`, also one whose AI ignores the Stop. */
export const stopBot =
  (botId: BotId, force: boolean) =>
  (view: RosterView): RosterView =>
    withBot(view, botId, (bot) =>
      botStop(bot) === "hidden"
        ? bot
        : having(bot, { stopping: true, ...(force ? { forceStop: false } : {}) }),
    );

/** `stopBot`, for the work addressed to the room. */
export const stopRoom =
  (roomId: RoomId, force: boolean) =>
  (view: RosterView): RosterView =>
    withRoom(view, roomId, (item) => {
      if (item.room.status === "archived" || roomStop(item.room) === "hidden") return item;
      // Nobody answers in a room whose work is ending, as the server says it.
      const stopping: Room =
        item.room.work === "stopping"
          ? item.room
          : { ...item.room, work: "stopping", answering: [], memberWork: [] };
      const room = force ? having(stopping, { forceStop: false }) : stopping;
      return room === item.room ? item : { ...item, room };
    });

/** Pins the app after the others, or takes it off the strip. */
export const pinApp =
  (appId: BotAppId, pinned: boolean) =>
  (view: RosterView): RosterView => {
    const key: PinKey = { _tag: "app", appId };
    return pinned && !hasPlace(view, key) ? view : withPin(view, key, pinned);
  };

/** `room` in the archive since `at`, where it has no work; one there already stays as it is. */
const archived = (room: Room, at: DateTime.Utc): Room => {
  if (room.status === "archived") return room;
  const { id, name, pinned, hidden, botsOnly, createdAt, members } = room;
  return {
    id,
    name,
    pinned,
    hidden,
    ...(botsOnly === undefined ? {} : { botsOnly }),
    createdAt,
    members,
    status: "archived",
    archivedAt: at,
  };
};

/**
 * Pins, hides or archives the room, as of `now`. Its name and its members are
 * the room form's, which says itself that it saves; and a room taken out of
 * the archive waits for the server, or its composer would take a message the
 * server still refuses.
 */
export const placeRoom =
  (roomId: RoomId, changes: RoomChanges, now: DateTime.Utc) =>
  (view: RosterView): RosterView => {
    const found = findItem(
      view,
      (item): item is RoomItem => item._tag === "room" && item.room.id === roomId,
    );
    if (found === undefined) return view;
    const key: PinKey = { _tag: "room", roomId };
    const hidden = changes.hidden ?? found.room.hidden;
    const pinned = pinAfter(view, key, hidden, changes.pinned);
    const placed = withRoom(view, roomId, (item) => {
      const kept = having(item.room, { hidden, ...(pinned === undefined ? {} : { pinned }) });
      const room = changes.archived === true ? archived(kept, now) : kept;
      return room === item.room ? item : { ...item, room };
    });
    return pinned === undefined ? placed : withPin(placed, key, pinned);
  };

/** `placeRoom` once the server answered with the room: what only it could say comes from there. */
export const roomPlaced =
  (room: Room, changes: RoomChanges, now: DateTime.Utc) =>
  (view: RosterView): RosterView =>
    withRoom(placeRoom(room.id, changes, now)(view), room.id, (item) => {
      if (changes.archived === false && item.room.status === "archived") return { ...item, room };
      if (changes.name === undefined && changes.members === undefined) return item;
      const { members } = item.room;
      const same =
        members.length === room.members.length &&
        members.every((member, index) => member === room.members[index]);
      const next = having(item.room, {
        name: room.name,
        ...(same ? {} : { members: room.members }),
      });
      return next === item.room ? item : { ...item, room: next };
    });

const samePins = (a: Pins, b: Pins) =>
  a.length === b.length &&
  a.every((pin, index) => {
    const other = b[index];
    return other !== undefined && pinKeyText(pin) === pinKeyText(other);
  });

/** Sets the Pinned strip to what `arrange` makes of it, and each row's pin to whether it is there. */
export const arrangeStrip =
  (arrange: (pins: Pins) => Pins) =>
  (view: RosterView): RosterView => {
    const arranged = withPins(view, (pins) => {
      const next = arrange(pins);
      return samePins(next, pins) ? pins : next;
    });
    if (arranged.strip === null) return view;
    const held = new Set(arranged.strip.pins.map(pinKeyText));
    return withItems(arranged, (items) =>
      mapped(items, (item) => {
        if (item._tag === "bot") {
          const bot = having(item.bot, { pinned: held.has(`bot:${item.bot.id}`) });
          return bot === item.bot ? item : { ...item, bot };
        }
        const room = having(item.room, { pinned: held.has(`room:${item.room.id}`) });
        return room === item.room ? item : { ...item, room };
      }),
    );
  };

/** `view` with the unread mark of `target`'s conversation as `next` gives it from the last thing said there. */
const withUnread = (
  view: RosterView,
  target: EntryTarget,
  next: (unread: boolean, last: EntryPreview | null) => boolean,
) => {
  if (target._tag === "room") {
    return withRoom(view, target.roomId, (item) =>
      having(item, { unread: next(item.unread, item.lastEntry) }),
    );
  }
  return withBots(view, (item) => {
    if (item.bot.id !== target.botId) return item;
    if (target._tag === "conversation") {
      return having(item, { unread: next(item.unread, item.lastEntry) });
    }
    if (item.telegram === undefined) return item;
    const telegram = having(item.telegram, {
      unread: next(item.telegram.unread, item.telegram.lastEntry),
    });
    return telegram === item.telegram ? item : { ...item, telegram };
  });
};

/** Marks `target` read through `through`: what was said after it stays unread. */
export const readThrough =
  (target: EntryTarget, through: EntryOrder) =>
  (view: RosterView): RosterView =>
    withUnread(
      view,
      target,
      (unread, last) => unread && !(last !== null && last.order !== null && last.order <= through),
    );

/**
 * Marks `target` unread, where the row shows that a bot had the last word.
 * Elsewhere only the server knows whether there is something to be unread.
 */
export const unread =
  (target: EntryTarget) =>
  (view: RosterView): RosterView =>
    withUnread(
      view,
      target,
      (already, last) => already || (last !== null && last.author._tag !== "operator"),
    );

/** Takes a deleted room off the roster and the strip. */
export const removeRoom =
  (roomId: RoomId) =>
  (view: RosterView): RosterView => {
    const rest = withItems(view, (items) =>
      items.some((item) => item._tag === "room" && item.room.id === roomId)
        ? items.filter((item) => item._tag === "bot" || item.room.id !== roomId)
        : items,
    );
    return withPin(rest, { _tag: "room", roomId }, false);
  };

/**
 * Takes a bot deleted at `now` off the roster, the strip and its rooms, of
 * which one left with too few members goes to the archive.
 */
export const removeBot =
  (botId: BotId, now: DateTime.Utc) =>
  (view: RosterView): RosterView => {
    const rest = withItems(view, (items) =>
      mapped(
        items.some((item) => item._tag === "bot" && item.bot.id === botId)
          ? items.filter((item) => item._tag === "room" || item.bot.id !== botId)
          : items,
        (item) => {
          if (item._tag === "bot" || !item.room.members.includes(botId)) return item;
          const members = item.room.members.filter((member) => member !== botId);
          const room = { ...item.room, members };
          return { ...item, room: members.length < ROOM_MEMBERS.min ? archived(room, now) : room };
        },
      ),
    );
    return withPin(rest, { _tag: "bot", botId }, false);
  };

/** Adds a section after the others, with `botId` in it when given. */
export const addSection =
  (section: Section, botId: BotId | null) =>
  (view: RosterView): RosterView => {
    if (view.sections === null) return view;
    const added = view.sections.some(({ id }) => id === section.id)
      ? view
      : { ...view, sections: [...view.sections, section] };
    return botId === null ? added : placeBot(botId, { sectionId: section.id })(added);
  };

/** Renames the section or moves it among the others. */
export const changeSection =
  (sectionId: SectionId, { name, before }: SectionChanges) =>
  (view: RosterView): RosterView => {
    const { sections } = view;
    const found = sections?.find(({ id }) => id === sectionId);
    if (sections === null || found === undefined) return view;
    const section = having(found, name === undefined ? {} : { name });
    const others = sections.filter(({ id }) => id !== sectionId);
    const place = before === null ? others.length : others.findIndex(({ id }) => id === before);
    // Before a section that is gone, or before itself, it stays where it is.
    const next =
      before === undefined || place === -1
        ? sections.map((each) => (each === found ? section : each))
        : others.toSpliced(place, 0, section);
    return next.every((each, index) => each === sections[index])
      ? view
      : { ...view, sections: next };
  };

/** Takes the section away; its bots stay, in none. */
export const removeSection =
  (sectionId: SectionId) =>
  (view: RosterView): RosterView => {
    if (view.sections === null || !view.sections.some(({ id }) => id === sectionId)) return view;
    return withBots(
      { ...view, sections: view.sections.filter(({ id }) => id !== sectionId) },
      (item) =>
        item.bot.sectionId === sectionId
          ? { ...item, bot: { ...item.bot, sectionId: null } }
          : item,
    );
  };
