// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type Bot,
  type BotId,
  type Entry,
  type PinKey,
  type PinsVersion,
  type Room,
  type RoomId,
  type RosterItem,
  type RosterItemKey,
  RosterVersion,
  type Section,
} from "@j3-bots/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { BotStore } from "../bots/BotStore.ts";
import { TelegramSummaries } from "../channels/telegram/Summaries.ts";
import { Entries } from "../entries/Entries.ts";
import { previewOf } from "../entries/preview.ts";
import {
  ChangeLog,
  type ChangeScope,
  type Told,
  type ToldAfter,
} from "../persistence/ChangeLog.ts";
import { PinStore } from "../pins/PinStore.ts";
import { Rooms } from "../rooms/Rooms.ts";
import { Sections } from "../sections/Sections.ts";
import { type RoomActivity, RoomStates } from "../turns/RoomStates.ts";
import { sameWork } from "../turns/turnWork.ts";
import { WorkSteps } from "../turns/WorkSteps.ts";

/** What the server serves beside the roster, as every frame that stands for the whole roster says. */
const SERVES = {
  /** `message.send` takes `conversationMentions`, so clients offer `@` in a bot's conversation. */
  conversationMentions: true,
  /** `message.send` takes `quotes`, so clients offer Reply and Quote. */
  quotes: true,
  /** `message.send` takes a comment on a quoted passage, so clients offer one. */
  quoteComments: true,
  /** `message.send` takes `pages` (decision 0123), so clients put a page asked about as a chip. */
  pages: true,
  /** The server takes screen recordings (`HTTP_PATHS.recordingUploads`), so clients offer one. */
  screenRecordings: true,
  /** The voice socket takes `start`'s `transcript`, so the desktop app writes down a recording's voice. */
  recordingTranscripts: true,
  /** The server keeps themes (`ThemeRpcs`) and takes `say`'s theme offer, so clients offer them. */
  themes: true,
  /** The server takes `room.form`, `room.join` and `room.undoJoin`, so clients offer the gesture. */
  formsRooms: true,
  /** The server runs J3 Bots' own browsers and shares their tabs (decision 0110). */
  sharedBrowser: true,
  /** The server keeps the person's bookmarks (`BookmarkRpcs`, decision 0113). */
  bookmarks: true,
  /** The server keeps the reading list (`ReadingListRpcs`, decision 0168). */
  readingList: true,
  /** The server keeps the person's saved tab groups (`TabGroupRpcs`, decision 0174). */
  tabGroups: true,
  /** The server keeps bot apps (`BotAppRpcs`, decision 0131). */
  apps: true,
  /** The server serves the computer link (`HTTP_PATHS.computerLink`, decision 0143). */
  computers: true,
  /** The server serves the screen link (`HTTP_PATHS.screenLink`, decision 0192). */
  screenRuns: true,
  /** `secrets.matchLogins` compares a login with the saved ones. */
  loginMatches: true,
  /** The server connects the person's own T3 Code (`T3CodeRpcs`, `withLoopback`, decision 0116). */
  t3Code: true,
  /** The server saves and fills the person's logins from a desktop's browser (decision 0114). */
  personLogins: true,
  /** The server signs in with the person's login where a site asks over HTTP (decision 0162). */
  siteSignIns: true,
  /** The server runs Password Checkup and checks a sign-in's password for leaks (decision 0176). */
  passwordCheckup: true,
  /** The server is a channel to Telegram (`TelegramRpcs`, decision 0133). */
  telegram: true,
  /** The server keeps and fills the person's addresses, listed on request (decision 0144). */
  addresses: true,
  /** The server keeps and fills the person's cards, listed on request (decision 0146). */
  cards: true,
  /** The server searches the words of messages (`messages.search`, decision 0153). */
  messageSearch: true,
  /** Every `ask` question takes a typed answer, whatever its `acceptsText` (`Cards`). */
  freeAnswers: true,
} as const;

/** What a frame that stands for the whole roster says beside its rows. */
type Whole = typeof SERVES & {
  readonly sections: ReadonlyArray<Section>;
  /** The Pinned strip, first to last (decision 0132), and its version. */
  readonly pins: ReadonlyArray<PinKey>;
  readonly pinsVersion: PinsVersion;
  /** Where the roster stands with this frame applied (decision 0157). */
  readonly version: RosterVersion;
};

export type RosterFrame =
  | ({ readonly _tag: "snapshot"; readonly items: ReadonlyArray<RosterItem> } & Whole)
  | ({
      readonly _tag: "resumed";
      readonly upsert: ReadonlyArray<RosterItem>;
      readonly remove: ReadonlyArray<RosterItemKey>;
    } & Whole)
  | {
      readonly _tag: "changed";
      readonly upsert: ReadonlyArray<RosterItem>;
      readonly remove: ReadonlyArray<RosterItemKey>;
      /** Every section, when the sections changed. */
      readonly sections?: ReadonlyArray<Section>;
      /** The whole Pinned strip and its version, when it changed. */
      readonly pins?: ReadonlyArray<PinKey>;
      readonly pinsVersion?: PinsVersion;
      readonly version: RosterVersion;
    };

/** A `changed` frame before it takes the version of the change it came from. */
type Changed = Omit<Extract<RosterFrame, { readonly _tag: "changed" }>, "version">;

/** The scopes the roster follows: its items, its sections and the Pinned strip. */
type RosterScope = Exclude<ChangeScope, { readonly _tag: "routines" | "app" | "apps" }>;

const itemKey = (item: RosterItem) =>
  item._tag === "bot" ? `bot:${item.bot.id}` : `room:${item.room.id}`;

const createdAtOf = (item: RosterItem) =>
  item._tag === "bot" ? item.bot.createdAt : item.room.createdAt;

const pinnedOf = (item: RosterItem) => (item._tag === "bot" ? item.bot.pinned : item.room.pinned);

/** Whether the item asks for the operator: something unread, or a bot waiting on them. */
const callsOf = (item: RosterItem) =>
  item.unread || (item._tag === "bot" && item.bot.state._tag === "waiting");

/**
 * The roster's order: pinned first, then what calls for the operator, then the
 * most recent activity, then the oldest created. Hidden bots are in the list:
 * clients keep them out of view, and search still finds them.
 */
const compare = (a: RosterItem, b: RosterItem): number => {
  if (pinnedOf(a) !== pinnedOf(b)) return pinnedOf(a) ? -1 : 1;
  if (callsOf(a) !== callsOf(b)) return callsOf(a) ? -1 : 1;
  // Newest activity first; an item with none yet after every item with some.
  if (a.lastActivityAt === null || b.lastActivityAt === null) {
    if (a.lastActivityAt !== b.lastActivityAt) return a.lastActivityAt === null ? 1 : -1;
  } else {
    const activity = DateTime.Order(b.lastActivityAt, a.lastActivityAt);
    if (activity !== 0) return activity;
  }
  return DateTime.Order(createdAtOf(a), createdAtOf(b));
};

/**
 * Every bot and room, with a preview of its last entry and whether it is
 * unread, and the sections that group the bots.
 */
export class Roster extends Context.Service<
  Roster,
  {
    /** The current roster, in its order. */
    readonly items: Effect.Effect<ReadonlyArray<RosterItem>>;
    /**
     * A snapshot, then each item as it changes or goes away. From `after`, a
     * version this run of the server sent, `resumed` in place of the
     * snapshot: what changed since, and what went (decision 0157).
     */
    readonly subscribe: (after: RosterVersion | null) => Stream.Stream<RosterFrame>;
  }
>()("@j3-bots/server/roster/Roster") {}

/** Whether a room's work, who answers there, their plans and little ones, and its Force stop read the same. */
const sameActivity = (a: RoomActivity, b: RoomActivity) =>
  a.work === b.work &&
  a.forceStop === b.forceStop &&
  a.answering.length === b.answering.length &&
  a.answering.every((id, index) => id === b.answering[index]) &&
  a.memberWork.length === b.memberWork.length &&
  a.memberWork.every(
    (member, index) =>
      member.botId === b.memberWork[index]?.botId &&
      sameWork(member.work, b.memberWork[index]?.work ?? null),
  );

export const layer = Layer.effect(
  Roster,
  Effect.gen(function* () {
    const bots = yield* BotStore;
    const rooms = yield* Rooms;
    const sections = yield* Sections;
    const pins = yield* PinStore;
    const entries = yield* Entries;
    const changes = yield* ChangeLog;
    const roomStates = yield* RoomStates;
    const workSteps = yield* WorkSteps;
    const telegram = yield* TelegramSummaries;

    /**
     * The rows of these bots and rooms, in the order given, read together: a
     * few queries however many there are.
     */
    const itemsOf = Effect.fn("Roster.itemsOf")(function* (
      botsNow: ReadonlyArray<Bot>,
      roomsNow: ReadonlyArray<Room>,
    ) {
      const summaries = yield* entries.summaries([
        ...botsNow.map((bot) => ({ _tag: "conversation", botId: bot.id }) as const),
        ...roomsNow.map((room) => ({ _tag: "room", roomId: room.id }) as const),
      ]);
      const onTelegram = yield* telegram.of(botsNow.map((bot) => bot.id));
      const lasts = [
        ...summaries.map((summary) => Option.getOrNull(summary.last)),
        ...[...onTelegram.values()].map((summary) => Option.getOrNull(summary.last)),
      ];
      // A work fold shows the step that says what it did.
      const steps = yield* workSteps.shown(
        lasts.flatMap((last) => (last?._tag === "work-fold" ? [last.id] : [])),
      );
      const preview = (last: Entry | null) =>
        last === null ? null : previewOf(last, steps.get(last.id) ?? null);

      const botItems = botsNow.map((bot, index): RosterItem => {
        const last = Option.getOrNull(summaries[index]?.last ?? Option.none());
        const unread = summaries[index]?.unread ?? false;
        const onIt = onTelegram.get(bot.id);
        if (onIt === undefined) {
          return {
            _tag: "bot",
            bot,
            lastEntry: preview(last),
            lastActivityAt: last?.createdAt ?? null,
            unread,
          };
        }
        // The row sorts by whichever of the bot's conversations spoke last; the
        // unread mark stays the apps' own, since Telegram told of its messages.
        const { username, state, blocked, waiting, live, undelivered } = onIt;
        const telegramLast = Option.getOrNull(onIt.last);
        const activity = [last?.createdAt, telegramLast?.createdAt].flatMap((at) =>
          at === undefined ? [] : [at],
        );
        return {
          _tag: "bot",
          bot,
          lastEntry: preview(last),
          lastActivityAt: activity.reduce<DateTime.Utc | null>(
            (latest, at) => (latest === null ? at : DateTime.max(latest, at)),
            null,
          ),
          unread,
          telegram: {
            username,
            state,
            blocked,
            unread: onIt.unread,
            waiting,
            live,
            undelivered,
            lastEntry: preview(telegramLast),
            lastActivityAt: telegramLast?.createdAt ?? null,
          },
        };
      });
      const roomItems = roomsNow.map((room, index): RosterItem => {
        const summary = summaries[botsNow.length + index];
        const last = Option.getOrNull(summary?.last ?? Option.none());
        // A room the operator just formed comes in at the top, before its team has said a word.
        const formedAt = room.status === "active" && room.formation !== undefined;
        return {
          _tag: "room",
          room,
          lastEntry: preview(last),
          lastActivityAt: last?.createdAt ?? (formedAt ? room.createdAt : null),
          unread: summary?.unread ?? false,
        };
      });
      return [...botItems, ...roomItems];
    });

    const items = Effect.gen(function* () {
      const botsNow = (yield* bots.list).map(({ bot }) => bot);
      const roomsNow = yield* rooms.list;
      return (yield* itemsOf(botsNow, roomsNow)).toSorted(compare);
    });

    const versionOf = (number: number) => RosterVersion.make(`${changes.run}.${number}`);

    /** The number a version this run of the server sent stands at, or none. */
    const numberOf = (version: RosterVersion): Option.Option<number> => {
      const dot = version.lastIndexOf(".");
      if (dot < 0 || version.slice(0, dot) !== changes.run) return Option.none();
      const digits = version.slice(dot + 1);
      const number = Number(digits);
      return /^\d+$/.test(digits) && Number.isSafeInteger(number)
        ? Option.some(number)
        : Option.none();
    };

    /**
     * The scopes told after a version, when this run of the server sent it and
     * told them all; none otherwise, and the subscriber starts from a
     * snapshot: a version of another run, one this run never reached, or not
     * one at all.
     */
    const toldSince = Effect.fn("Roster.toldSince")(function* (after: RosterVersion | null) {
      if (after === null) return Option.none<ToldAfter>();
      const number = numberOf(after);
      if (Option.isNone(number)) return Option.none<ToldAfter>();
      return yield* changes.toldAfter(number.value);
    });

    const subscribe = (after: RosterVersion | null) =>
      Stream.unwrap(
        Effect.gen(function* () {
          // Joined before the roster is read, so no change falls between: one
          // told after the number read here comes through it, whether or not
          // the reading already has it.
          const signals = yield* changes.subscribeTold;
          const since = yield* toldSince(after);
          // The activity each active room was last sent with, to this subscriber.
          const sentActivity = new Map<RoomId, RoomActivity>();
          // Each item as this subscriber last got it. A change signals a bot or a
          // room whenever anything of it may have changed, as every event of a
          // turn does; an item that comes out as it was sent is not sent again.
          const lastSent = new Map<string, RosterItem>();
          const sent = (item: RosterItem) => {
            lastSent.set(itemKey(item), item);
            if (item._tag !== "room") return item;
            if (item.room.status === "active") {
              const { work, answering, memberWork, forceStop } = item.room;
              sentActivity.set(item.room.id, { work, answering, memberWork, forceStop });
            } else sentActivity.delete(item.room.id);
            return item;
          };
          /** The items that differ from what this subscriber last got, recorded as sent. */
          const unsent = (items: ReadonlyArray<RosterItem>) =>
            items
              .filter((item) => {
                const before = lastSent.get(itemKey(item));
                return before === undefined || !Equal.equals(before, item);
              })
              .map(sent);

          /**
           * The rooms whose activity changed for this subscriber, among the
           * bot's. The turns, wakes and Stops that make a room's work, and who
           * answers there, are its members' work, so a change of a member is
           * when the room's may change too.
           */
          const roomsOfBot = Effect.fn("Roster.roomsOfBot")(function* (bot: Bot) {
            const activities = yield* roomStates.activityOfBot(bot.id);
            const changed: Array<Room> = [];
            for (const [roomId, activity] of activities) {
              const before = sentActivity.get(roomId);
              if (before !== undefined && sameActivity(before, activity)) continue;
              const room = yield* rooms.find(roomId);
              if (Option.isSome(room)) changed.push(room.value);
            }
            return changed;
          });

          /** The frame for one changed scope: the item as it is now, or its removal. */
          const changedOf = Effect.fn("Roster.changedOf")(function* (scope: RosterScope) {
            if (scope._tag === "pins") {
              const strip = yield* pins.strip;
              return {
                _tag: "changed",
                upsert: [],
                remove: [],
                pins: strip.pins,
                pinsVersion: strip.version,
              } satisfies Changed;
            }
            if (scope._tag === "sections") {
              return {
                _tag: "changed",
                upsert: [],
                remove: [],
                sections: yield* sections.list,
              } satisfies Changed;
            }
            if (scope._tag === "room") {
              const room = yield* rooms.find(scope.roomId);
              if (Option.isSome(room)) {
                return {
                  _tag: "changed",
                  upsert: unsent(yield* itemsOf([], [room.value])),
                  remove: [],
                } satisfies Changed;
              }
              sentActivity.delete(scope.roomId);
              lastSent.delete(`room:${scope.roomId}`);
              return {
                _tag: "changed",
                upsert: [],
                remove: [{ _tag: "room", roomId: scope.roomId }],
              } satisfies Changed;
            }
            const bot = yield* bots.find(scope.botId);
            if (Option.isNone(bot)) {
              lastSent.delete(`bot:${scope.botId}`);
              return {
                _tag: "changed",
                upsert: [],
                remove: [{ _tag: "bot", botId: scope.botId }],
              } satisfies Changed;
            }
            return {
              _tag: "changed",
              upsert: unsent(yield* itemsOf([bot.value.bot], yield* roomsOfBot(bot.value.bot))),
              remove: [],
            } satisfies Changed;
          });

          /**
           * What changed since the subscriber's version: each bot told about,
           * and the rooms it is a member of, whose activity is its members'
           * work; each room told about; what is gone of either; and the
           * sections, the Pinned strip and what the server serves, whole.
           */
          const resumed = Effect.fn("Roster.resumed")(function* (told: ToldAfter) {
            const botIds = new Set<BotId>();
            const roomIds = new Set<RoomId>();
            for (const scope of told.scopes) {
              if (scope._tag === "room") roomIds.add(scope.roomId);
              else if (
                scope._tag === "bot" ||
                scope._tag === "conversation" ||
                scope._tag === "telegram"
              )
                botIds.add(scope.botId);
            }
            const botsNow = (yield* bots.findAll([...botIds])).map(({ bot }) => bot);
            const roomsNow = yield* rooms.among([...roomIds], [...botIds]);
            const found = new Set<string>([
              ...botsNow.map((bot) => bot.id),
              ...roomsNow.map((room) => room.id),
            ]);
            const sectionsNow = yield* sections.list;
            const pinsNow = yield* pins.strip;
            return {
              _tag: "resumed",
              upsert: (yield* itemsOf(botsNow, roomsNow)).map(sent),
              remove: [
                ...[...botIds].flatMap((botId): Array<RosterItemKey> =>
                  found.has(botId) ? [] : [{ _tag: "bot", botId }],
                ),
                ...[...roomIds].flatMap((roomId): Array<RosterItemKey> =>
                  found.has(roomId) ? [] : [{ _tag: "room", roomId }],
                ),
              ],
              sections: sectionsNow,
              pins: pinsNow.pins,
              pinsVersion: pinsNow.version,
              version: versionOf(told.number),
              ...SERVES,
            } satisfies RosterFrame;
          });

          const snapshot = Effect.fn("Roster.snapshot")(function* () {
            const number = yield* changes.told;
            const itemsNow = yield* items;
            const sectionsNow = yield* sections.list;
            const pinsNow = yield* pins.strip;
            return {
              _tag: "snapshot",
              items: itemsNow.map(sent),
              sections: sectionsNow,
              pins: pinsNow.pins,
              pinsVersion: pinsNow.version,
              version: versionOf(number),
              ...SERVES,
            } satisfies RosterFrame;
          });

          const first: RosterFrame = Option.isSome(since)
            ? yield* resumed(since.value)
            : yield* snapshot();

          return Stream.concat(
            Stream.succeed(first),
            Stream.fromSubscription(signals).pipe(
              Stream.filter(
                (told): told is Told & { readonly scope: RosterScope } =>
                  told.scope._tag !== "routines" &&
                  told.scope._tag !== "app" &&
                  told.scope._tag !== "apps",
              ),
              Stream.mapEffect((told) =>
                Effect.map(changedOf(told.scope), (frame): RosterFrame => ({
                  ...frame,
                  version: versionOf(told.number),
                })),
              ),
              Stream.filter(
                (frame) =>
                  frame._tag !== "changed" ||
                  frame.upsert.length > 0 ||
                  frame.remove.length > 0 ||
                  frame.sections !== undefined ||
                  frame.pins !== undefined,
              ),
            ),
          );
        }),
      );

    return Roster.of({ items, subscribe });
  }),
);
