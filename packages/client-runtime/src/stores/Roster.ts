// SPDX-License-Identifier: AGPL-3.0-or-later
import type {
  Bot,
  BotId,
  EntryOrder,
  EntryTarget,
  MessageSearchPage,
  Pins,
  PinsVersion,
  RoomId,
  RosterItem,
  RosterItemKey,
  RosterSnapshot,
  RosterVersion,
  Section,
  SectionId,
} from "@j3-bots/contracts";
import { pinKeyText } from "@j3-bots/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { Connection, type J3RpcClient } from "../connection/Connection.ts";
import {
  Actions,
  type IntentResult,
  intentResult,
  refusedWith,
  roomStopAction,
  stopAction,
} from "../intents/Actions.ts";
import { Cell, type Readable, waitFor } from "../Store.ts";
import { Conversations } from "./Conversations.ts";
import { LocalCache } from "./LocalCache.ts";
import { loading, markStale, ready, type Synced } from "./synced.ts";

const keyOf = (item: RosterItem | RosterItemKey) =>
  item._tag === "bot"
    ? `bot:${"bot" in item ? item.bot.id : item.botId}`
    : `room:${"room" in item ? item.room.id : item.roomId}`;

/** A pending question or approval, or something the operator has not read. */
export const needsOperator = (item: RosterItem) =>
  item.unread || (item._tag === "bot" && item.bot.state._tag === "waiting");

/**
 * Whether the bot or room is hidden: out of the roster's rows, among the
 * hidden conversations, still running and notifying.
 */
export const isHidden = (item: RosterItem): boolean =>
  item._tag === "bot" ? item.bot.hidden : item.room.hidden;

/** Where a bot sits in the roster. Fields left out keep their value. */
export interface BotPlacement {
  readonly pinned?: boolean;
  readonly hidden?: boolean;
  /** True makes this bot the primary one, and the one before it not. */
  readonly primary?: true;
  /** A section, or null for none. Only for a server that has sections. */
  readonly sectionId?: SectionId | null;
}

/** What `updateSection` changes. Fields left out keep their value. */
export interface SectionChanges {
  readonly name?: string;
  /** Moves the section before this one, or after every other with null. */
  readonly before?: SectionId | null;
}

/** Who the operator has and what each is doing, live. Items are in the server's order. */
export class Roster extends Context.Service<
  Roster,
  {
    readonly state: Readable<Synced<ReadonlyArray<RosterItem>>>;
    /**
     * The sections, in the operator's order, or null until a roster snapshot
     * carries them. Only while it is not null does a client offer sections
     * and Mark as unread.
     */
    readonly sections: Readable<ReadonlyArray<Section> | null>;
    /**
     * Whether the server takes mentions of bots and rooms in a bot's
     * conversation, as its latest roster snapshot says. Only then does a
     * client offer `@` there.
     */
    readonly conversationMentions: Readable<boolean>;
    /**
     * Whether the server takes quotes on a message, as its latest roster
     * snapshot says. Only then does a client offer Reply and Quote.
     */
    readonly quotes: Readable<boolean>;
    /**
     * Whether the server takes the operator's comment on a passage they
     * quote (decision 0106), as its latest roster snapshot says. Only then
     * does a client offer one.
     */
    readonly quoteComments: Readable<boolean>;
    /**
     * Whether the server takes the pages of J3 Bots' browser a message asks
     * about (decision 0123), as its latest roster snapshot says. Only then
     * does a client put a page in the draft as a chip.
     */
    readonly pages: Readable<boolean>;
    /**
     * Whether the server takes screen recordings (decision 0098), uploaded
     * in resumable pieces, as its latest roster snapshot says. Only then does
     * a client offer to record the screen.
     */
    readonly screenRecordings: Readable<boolean>;
    /**
     * Whether the server forms and joins rooms with a gesture (`room.form`,
     * `room.join`), as its latest roster snapshot says. Only then does a
     * client let a bot be dropped on another bot or a room.
     */
    readonly formsRooms: Readable<boolean>;
    /**
     * Whether the server writes down a screen recording's voice through its
     * speech recognition (`recordingTranscripts`), as its latest roster
     * snapshot says. Only then does the desktop app ask it to.
     */
    readonly recordingTranscripts: Readable<boolean>;
    /**
     * Whether the server keeps themes (decision 0104), as its latest roster
     * snapshot says. Only then does a client offer saved themes, the
     * server's default and Create from colors.
     */
    readonly themes: Readable<boolean>;
    /**
     * Whether the server behind `client`, one session's, keeps themes, once
     * that session's roster snapshot has said so. A client asks a server for
     * themes only then: the last session's word may be an older server's.
     */
    readonly themesOn: (client: J3RpcClient) => Effect.Effect<boolean>;
    /**
     * Whether the server runs J3 Bots' own browsers and shares its tabs
     * (`sharedBrowser`, decision 0110), as its latest roster snapshot says.
     * Only then does a client show every tab, open and close them, and take
     * a touch on the page as using it.
     */
    readonly sharedBrowser: Readable<boolean>;
    /** `themesOn` for `sharedBrowser`: whether the server behind `client` shares its tabs. */
    readonly sharedBrowserOn: (client: J3RpcClient) => Effect.Effect<boolean>;
    /**
     * Whether the server keeps the person's bookmarks (`bookmarks`, decision
     * 0113), as its latest roster snapshot says. Only then does a client show
     * and change them.
     */
    readonly bookmarks: Readable<boolean>;
    /** `themesOn` for `bookmarks`: whether the server behind `client` keeps bookmarks. */
    readonly bookmarksOn: (client: J3RpcClient) => Effect.Effect<boolean>;
    /**
     * Whether the server keeps the reading list (`readingList`, decision
     * 0168), as its latest roster snapshot says. Only then does a client show it.
     */
    readonly readingList: Readable<boolean>;
    /** `themesOn` for `readingList`: whether the server behind `client` keeps the reading list. */
    readonly readingListOn: (client: J3RpcClient) => Effect.Effect<boolean>;
    /**
     * Whether the server keeps the person's saved tab groups (`tabGroups`,
     * decision 0174), as its latest roster snapshot says. Only then does a
     * client save a group or show the saved ones.
     */
    readonly tabGroups: Readable<boolean>;
    /** `themesOn` for `tabGroups`: whether the server behind `client` keeps saved tab groups. */
    readonly tabGroupsOn: (client: J3RpcClient) => Effect.Effect<boolean>;
    /**
     * Whether the server has Telegram as a channel to the person's bots
     * (`telegram`, decision 0133): only then is Telegram offered, and a bot's
     * Telegram conversation shown.
     */
    readonly telegram: Readable<boolean>;
    /** `themesOn` for `telegram`: whether the server behind `client` has Telegram. */
    readonly telegramOn: (client: J3RpcClient) => Effect.Effect<boolean>;
    /** `themesOn` for `loginMatches`: whether the server behind `client` serves `secrets.matchLogins`. */
    readonly loginMatchesOn: (client: J3RpcClient) => Effect.Effect<boolean>;
    /**
     * `themesOn` for `t3Code` (decision 0116): whether the server behind
     * `client` connects the person's own T3 Code, and so takes
     * `connectors.subscribe`'s `withLoopback`.
     */
    readonly t3CodeOn: (client: J3RpcClient) => Effect.Effect<boolean>;
    /**
     * Whether the server saves and fills the person's own logins in a
     * desktop's browser (`personLogins`, decision 0114), as its latest roster
     * snapshot says. Only then does the desktop's browser offer to save a
     * login and show its key.
     */
    readonly personLogins: Readable<boolean>;
    /**
     * Whether the server signs in with the person's saved login where a site
     * asks over HTTP in a desktop's browser (`siteSignIns`, decision 0162),
     * as its latest roster snapshot says. Only then does the sign-in offer
     * the person's logins.
     */
    readonly siteSignIns: Readable<boolean>;
    /**
     * Whether the server runs Password Checkup (`passwordCheckup`, decision
     * 0176), as its latest roster snapshot says: Settings shows the checkup,
     * and the desktop's browser warns after a sign-in with a leaked
     * password, only then.
     */
    readonly passwordCheckup: Readable<boolean>;
    /**
     * Whether the server keeps addresses (`addresses`, decision 0144), as
     * its latest roster snapshot says: Settings shows them, and the
     * desktop's browser fills and saves them, only then.
     */
    readonly addresses: Readable<boolean>;
    /** `themesOn` for `addresses`: whether the server behind `client` lists addresses to a client that asks. */
    readonly addressesOn: (client: J3RpcClient) => Effect.Effect<boolean>;
    /**
     * Whether the server keeps payment cards (`cards`, decision 0146), as its
     * latest roster snapshot says: Settings shows them, and the desktop's
     * browser fills and saves them, only then.
     */
    readonly cards: Readable<boolean>;
    /** `themesOn` for `cards`: whether the server behind `client` lists cards to a client that asks. */
    readonly cardsOn: (client: J3RpcClient) => Effect.Effect<boolean>;
    /**
     * Whether the server lets bots use a computer over its desktop app's link
     * (`computers`, decision 0143), as its latest roster snapshot says. Only
     * then does the desktop app offer Settings → This computer.
     */
    readonly computers: Readable<boolean>;
    /**
     * Whether the server serves the screen link (`screenRuns`, decision 0192),
     * as its latest roster snapshot says. Only then does the desktop app offer
     * to have a bot on the screen.
     */
    readonly screenRuns: Readable<boolean>;
    /**
     * Whether the server keeps the person's bot apps (`apps`, decision 0131),
     * as its latest roster snapshot says. Only then does a client show them.
     */
    readonly apps: Readable<boolean>;
    /** `themesOn` for `apps`: whether the server behind `client` keeps bot apps. */
    readonly appsOn: (client: J3RpcClient) => Effect.Effect<boolean>;
    /**
     * Whether the server searches the words of messages (`messageSearch`,
     * decision 0153), as its latest roster snapshot says. Only then does a
     * client's search show the messages it finds.
     */
    readonly messageSearch: Readable<boolean>;
    /**
     * Whether the server takes a typed answer to every `ask` question
     * (`freeAnswers`), as its latest roster snapshot says. Only then does a
     * client offer the operator's own words on one whose `acceptsText` is
     * false (`questionsTakingWords`).
     */
    readonly freeAnswers: Readable<boolean>;
    /**
     * One page of the messages that hold `query`'s words, after the first
     * `offset` (`messages.search`). Only while `messageSearch` is true.
     */
    readonly searchMessages: (
      query: string,
      offset: number,
    ) => Effect.Effect<IntentResult<MessageSearchPage>>;
    /**
     * The Pinned strip, first to last, bots, rooms and apps together
     * (decision 0132), or null from a server that does not order it: the
     * client then pins as `Bot.pinned` and `Room.pinned` say.
     */
    readonly pins: Readable<Pins | null>;
    /**
     * Sets the Pinned strip to what `arrange` makes of it, first to last:
     * what it leaves out is unpinned. Only while `pins` is not null. When
     * another device or a bot changed the strip first, `arrange` is applied
     * again to the strip as it is now (`Conflict("pins-stale")`), so no
     * change is lost to another.
     */
    readonly arrangePins: (arrange: (pins: Pins) => Pins) => Effect.Effect<IntentResult>;
    /** Pins, hides, makes primary or moves the bot between sections. */
    readonly placeBot: (botId: BotId, placement: BotPlacement) => Effect.Effect<IntentResult<Bot>>;
    /**
     * Marks the conversation or room read through `through`, its latest entry
     * as the roster previews it (`EntryPreview.order`), without opening it.
     */
    readonly markRead: (target: EntryTarget, through: EntryOrder) => Effect.Effect<IntentResult>;
    /** Makes the conversation or room unread again, from the last thing a bot said there. */
    readonly markUnread: (target: EntryTarget) => Effect.Effect<IntentResult>;
    /** Adds a section after the others, with `botId` in it when given. */
    readonly createSection: (
      name: string,
      botId: BotId | null,
    ) => Effect.Effect<IntentResult<Section>>;
    readonly updateSection: (
      sectionId: SectionId,
      changes: SectionChanges,
    ) => Effect.Effect<IntentResult<Section>>;
    /** Deletes the section; its bots stay, in no section. */
    readonly deleteSection: (sectionId: SectionId) => Effect.Effect<IntentResult>;
    /** Ends the bot's running work and cancels what it has not received yet. */
    readonly stop: (botId: BotId) => Effect.Effect<IntentResult>;
    /**
     * Ends the work addressed to the room, and what it has not received yet.
     * Its bots' work for anyone else goes on.
     */
    readonly stopRoom: (roomId: RoomId) => Effect.Effect<IntentResult>;
    /**
     * Stop, for an AI that ignores it (`Bot.forceStop`): stops the bot as
     * `stop` does, and has its AI's program ended.
     */
    readonly forceStop: (botId: BotId) => Effect.Effect<IntentResult>;
    /** `forceStop`, for the work addressed to the room (`Room.forceStop`). */
    readonly forceStopRoom: (roomId: RoomId) => Effect.Effect<IntentResult>;
  }
>()("@j3-bots/client-runtime/stores/Roster") {}

/** The conversation or room a roster item is. */
const targetOf = (item: RosterItem): EntryTarget =>
  item._tag === "bot"
    ? { _tag: "conversation", botId: item.bot.id }
    : { _tag: "room", roomId: item.room.id };

/** How many conversations the device brings up to date while the operator has not opened them. */
const PREFETCHED = 4;
/** How long after the roster arrives the device starts on them, leaving the first moments to the operator. */
const PREFETCH_DELAY = "2 seconds";

/** When the item was last active, in milliseconds; never active comes last. */
const activeAt = (item: RosterItem) =>
  item.lastActivityAt === null
    ? Number.NEGATIVE_INFINITY
    : DateTime.toEpochMillis(item.lastActivityAt);

/**
 * The conversations the operator is likely to open next, most likely first:
 * the unread ones, then the pinned ones in the strip's order, then those
 * active most recently. Hidden ones are left out.
 */
const likelyNext = (
  items: ReadonlyArray<RosterItem>,
  strip: Pins | null,
  count: number,
): ReadonlyArray<EntryTarget> => {
  const shown = items
    .filter((item) => !(item._tag === "bot" ? item.bot.hidden : item.room.hidden))
    .toSorted((a, b) => activeAt(b) - activeAt(a));
  const place = new Map((strip ?? []).map((pin, index) => [pinKeyText(pin), index]));
  const pinned = shown
    .filter((item) => (item._tag === "bot" ? item.bot.pinned : item.room.pinned))
    .toSorted(
      (a, b) =>
        (place.get(keyOf(a)) ?? Number.POSITIVE_INFINITY) -
        (place.get(keyOf(b)) ?? Number.POSITIVE_INFINITY),
    );
  const picked = new Map<string, RosterItem>();
  for (const item of [...shown.filter((each) => each.unread), ...pinned, ...shown]) {
    if (picked.size >= count) break;
    picked.set(keyOf(item), item);
  }
  return [...picked.values()].map(targetOf);
};

/** How long a session waits for the device's copy of the roster, to resume from it, before it asks for all. */
const KEPT_WAIT = "1 second";

/** How many times an arrangement of the Pinned strip is made before a change keeps beating it. */
const ARRANGE_ATTEMPTS = 3;
/** How long a refused arrangement waits to hear of the strip that beat it. */
const STRIP_WAIT = "10 seconds";

export const layer = Layer.effect(
  Roster,
  Effect.gen(function* () {
    const connection = yield* Connection;
    const actions = yield* Actions;
    const conversations = yield* Conversations;
    const cache = yield* LocalCache;
    const state = new Cell<Synced<ReadonlyArray<RosterItem>>>(loading);
    const sections = new Cell<ReadonlyArray<Section> | null>(null);
    const conversationMentions = new Cell(false);
    const quotes = new Cell(false);
    const quoteComments = new Cell(false);
    const pages = new Cell(false);
    const screenRecordings = new Cell(false);
    const formsRooms = new Cell(false);
    const recordingTranscripts = new Cell(false);
    const themes = new Cell(false);
    const sharedBrowser = new Cell(false);
    const bookmarks = new Cell(false);
    const readingList = new Cell(false);
    const tabGroups = new Cell(false);
    const telegram = new Cell(false);
    const personLogins = new Cell(false);
    const siteSignIns = new Cell(false);
    const passwordCheckup = new Cell(false);
    const addresses = new Cell(false);
    const cards = new Cell(false);
    const computers = new Cell(false);
    const screenRuns = new Cell(false);
    const apps = new Cell(false);
    const messageSearch = new Cell(false);
    const freeAnswers = new Cell(false);
    // The strip with its version, which an arrangement names: one value, so
    // nothing ever reads the one without the other as it was with it.
    const strip = new Cell<{ readonly pins: Pins; readonly version: PinsVersion } | null>(null);
    const pins: Readable<Pins | null> = {
      get: () => strip.get()?.pins ?? null,
      subscribe: strip.subscribe,
    };
    // The session whose snapshot came last, with what it said of what the server serves.
    const snapshotOf = new Cell<{
      readonly client: J3RpcClient;
      readonly themes: boolean;
      readonly sharedBrowser: boolean;
      readonly bookmarks: boolean;
      readonly readingList: boolean;
      readonly tabGroups: boolean;
      readonly telegram: boolean;
      readonly loginMatches: boolean;
      readonly t3Code: boolean;
      readonly apps: boolean;
      readonly addresses: boolean;
      readonly cards: boolean;
    } | null>(null);

    /**
     * The version the roster stands at, as the frames applied last said, which
     * the next session resumes from (decision 0157); null while the roster
     * has none, as from a server that sends none.
     */
    let version: RosterVersion | null = null;

    /** Takes what a snapshot says besides its items: the sections, the strip and what the server serves. */
    const takeSnapshot = (frame: RosterSnapshot) => {
      sections.set(frame.sections ?? null);
      conversationMentions.set(frame.conversationMentions === true);
      quotes.set(frame.quotes === true);
      quoteComments.set(frame.quoteComments === true);
      pages.set(frame.pages === true);
      screenRecordings.set(frame.screenRecordings === true);
      formsRooms.set(frame.formsRooms === true);
      recordingTranscripts.set(frame.recordingTranscripts === true);
      themes.set(frame.themes === true);
      sharedBrowser.set(frame.sharedBrowser === true);
      bookmarks.set(frame.bookmarks === true);
      readingList.set(frame.readingList === true);
      tabGroups.set(frame.tabGroups === true);
      telegram.set(frame.telegram === true);
      personLogins.set(frame.personLogins === true);
      siteSignIns.set(frame.siteSignIns === true);
      passwordCheckup.set(frame.passwordCheckup === true);
      addresses.set(frame.addresses === true);
      cards.set(frame.cards === true);
      computers.set(frame.computers === true);
      screenRuns.set(frame.screenRuns === true);
      apps.set(frame.apps === true);
      messageSearch.set(frame.messageSearch === true);
      freeAnswers.set(frame.freeAnswers === true);
      strip.set(
        frame.pins === undefined ? null : { pins: frame.pins, version: frame.pinsVersion ?? 0 },
      );
    };
    // The latest snapshot, which the device keeps with the items as they are now.
    let lastSnapshot: RosterSnapshot | null = null;
    const captureRoster = (): RosterSnapshot | null => {
      const current = state.get();
      if (lastSnapshot === null || current._tag === "loading") return null;
      const drawn = strip.get();
      const held = sections.get();
      const { version: _taken, ...whole } = lastSnapshot;
      return {
        ...whole,
        items: current.value,
        // The version the items stand at, read in the same step as them.
        ...(version === null ? {} : { version }),
        ...(held === null ? {} : { sections: held }),
        ...(drawn === null ? {} : { pins: drawn.pins, pinsVersion: drawn.version }),
      };
    };

    /**
     * Takes a frame that stands for the whole roster, with the items it makes
     * (`items`): what it says besides them, and that the server behind
     * `client` says so.
     */
    const takeWhole = (client: J3RpcClient, frame: RosterSnapshot) => {
      takeSnapshot(frame);
      lastSnapshot = frame;
      version = frame.version ?? null;
      snapshotOf.set({
        client,
        themes: frame.themes === true,
        sharedBrowser: frame.sharedBrowser === true,
        bookmarks: frame.bookmarks === true,
        readingList: frame.readingList === true,
        tabGroups: frame.tabGroups === true,
        telegram: frame.telegram === true,
        loginMatches: frame.loginMatches === true,
        t3Code: frame.t3Code === true,
        apps: frame.apps === true,
        addresses: frame.addresses === true,
        cards: frame.cards === true,
      });
      state.set(ready(frame.items));
      // In the same step as the state, which an interruption cannot come between.
      cache.keepRoster(captureRoster);
    };

    /** The items with `remove` gone and `upsert` in, each where it was or after the others. */
    const merged = (
      items: ReadonlyArray<RosterItem>,
      frame: {
        readonly upsert: ReadonlyArray<RosterItem>;
        readonly remove: ReadonlyArray<RosterItemKey>;
      },
    ) => {
      const byKey = new Map(items.map((item) => [keyOf(item), item]));
      for (const key of frame.remove) byKey.delete(keyOf(key));
      for (const item of frame.upsert) byKey.set(keyOf(item), item);
      return [...byKey.values()];
    };

    // What the device kept shows, stale, until the server's roster arrives,
    // which then resumes from the version kept with it.
    const keptRead = yield* cache.roster.pipe(
      Effect.flatMap((kept) =>
        Effect.sync(() => {
          if (kept === null || state.get()._tag !== "loading") return;
          takeSnapshot(kept);
          lastSnapshot = kept;
          version = kept.version ?? null;
          state.set({ _tag: "ready", value: kept.items, stale: true });
        }),
      ),
      Effect.forkScoped,
    );

    /**
     * What the session asks to resume from: the version the roster stands
     * at, to a server that resumes (`ServerInfo.rosterResume`), once the
     * device's copy is read or has had its moment. Nothing otherwise, and the
     * server starts with a snapshot, as an older one always does.
     */
    const resumeFrom = Fiber.await(keptRead).pipe(
      Effect.timeoutOption(KEPT_WAIT),
      Effect.map(() =>
        connection.server.get()?.rosterResume === true &&
        state.get()._tag === "ready" &&
        version !== null
          ? { after: version }
          : null,
      ),
    );

    yield* connection
      .eachSession((client) =>
        Stream.unwrap(Effect.map(resumeFrom, (after) => client["roster.subscribe"](after))).pipe(
          Stream.runForEach((frame) =>
            // What the server counts unread may be what an open conversation
            // read before and another device marked unread since: its next
            // read goes out again. Before the roster shows it, so a read the
            // operator makes on seeing it is never dropped.
            Effect.forEach(
              (frame._tag === "snapshot" ? frame.items : frame.upsert).filter(
                (item) => item.unread,
              ),
              (item) => conversations.unreadOnServer(targetOf(item)),
              { discard: true },
            ).pipe(
              Effect.andThen(
                Effect.sync(() => {
                  if (frame._tag === "snapshot") return takeWhole(client, frame);
                  const current = state.get();
                  if (frame._tag === "resumed") {
                    // Asked for only with a roster to resume.
                    if (current._tag === "loading") return;
                    const { _tag, upsert, remove, ...whole } = frame;
                    return takeWhole(client, {
                      ...whole,
                      _tag: "snapshot",
                      items: merged(current.value, { upsert, remove }),
                    });
                  }
                  if (frame.sections !== undefined) sections.set(frame.sections);
                  if (frame.pins !== undefined) {
                    strip.set({ pins: frame.pins, version: frame.pinsVersion ?? 0 });
                  }
                  if (current._tag === "loading") return;
                  if (frame.version !== undefined) version = frame.version;
                  state.set({ ...current, value: merged(current.value, frame) });
                  cache.keepRoster(captureRoster);
                }),
              ),
            ),
          ),
          Effect.ensuring(Effect.sync(() => state.update(markStale))),
        ),
      )
      .pipe(Effect.forkScoped);

    // Once the roster is current, and the operator has had a moment, the
    // conversations likely to open next are brought up to date on the device.
    yield* connection
      .eachSession(() =>
        waitFor(state, (now) => now._tag === "ready" && !now.stale).pipe(
          Effect.andThen(Effect.sleep(PREFETCH_DELAY)),
          Effect.andThen(
            Effect.suspend(() => {
              const current = state.get();
              return current._tag === "loading"
                ? Effect.void
                : conversations.prefetch(likelyNext(current.value, pins.get(), PREFETCHED));
            }),
          ),
        ),
      )
      .pipe(Effect.forkScoped);

    // A Force stop is the same action as the Stop it follows: one of them at a time.
    const stopping = (force: boolean) =>
      Effect.fn("Roster.stop")(function* (botId: BotId) {
        const commandId = yield* actions.commandId;
        return yield* actions.run(
          stopAction(botId),
          null,
          connection.call((client) =>
            client[force ? "bot.forceStop" : "bot.stop"]({ commandId, botId }),
          ),
        );
      });
    const stop = stopping(false);
    const forceStop = stopping(true);

    const roomStopping = (force: boolean) =>
      Effect.fn("Roster.stopRoom")(function* (roomId: RoomId) {
        const commandId = yield* actions.commandId;
        return yield* actions.run(
          roomStopAction(roomId),
          null,
          connection.call((client) =>
            client[force ? "room.forceStop" : "room.stop"]({ commandId, roomId }),
          ),
        );
      });
    const searchMessages = Effect.fn("Roster.searchMessages")(function* (
      query: string,
      offset: number,
    ) {
      return yield* connection
        .call((client) => client["messages.search"]({ query, offset }))
        .pipe(Effect.exit, Effect.map(intentResult));
    });

    const stopRoom = roomStopping(false);
    const forceStopRoom = roomStopping(true);

    const placeBot = Effect.fn("Roster.placeBot")(function* (
      botId: BotId,
      placement: BotPlacement,
    ) {
      const commandId = yield* actions.commandId;
      return yield* connection
        .call((client) => client["bot.update"]({ commandId, botId, ...placement }))
        .pipe(Effect.exit, Effect.map(intentResult));
    });

    const arrangePins = Effect.fn("Roster.arrangePins")(function* (arrange: (pins: Pins) => Pins) {
      for (let attempt = 1; ; attempt++) {
        const drawn = strip.get();
        // A server that does not order the strip does not serve `pins.arrange`.
        if (drawn === null) return { _tag: "failed", failure: { _tag: "unexpected" } } as const;
        const { version } = drawn;
        const commandId = yield* actions.commandId;
        const result = yield* connection
          .call((client) =>
            client["pins.arrange"]({ commandId, pins: arrange(drawn.pins), version }),
          )
          .pipe(Effect.exit, Effect.map(intentResult));
        if (attempt === ARRANGE_ATTEMPTS || !refusedWith(result, "pins-stale")) return result;
        // The strip changed first: arrange again once this device has it.
        const heard = yield* waitFor(strip, (now) => now !== null && now.version !== version).pipe(
          Effect.timeoutOption(STRIP_WAIT),
        );
        if (heard._tag === "None") return result;
      }
    });

    const markRead = Effect.fn("Roster.markRead")(function* (
      target: EntryTarget,
      through: EntryOrder,
    ) {
      return yield* connection
        .call((client) => client["entries.markRead"]({ target, through }))
        .pipe(Effect.exit, Effect.map(intentResult));
    });

    const markUnread = Effect.fn("Roster.markUnread")(function* (target: EntryTarget) {
      const commandId = yield* actions.commandId;
      return yield* connection
        .call((client) => client["entries.markUnread"]({ commandId, target }))
        .pipe(Effect.exit, Effect.map(intentResult));
    });

    const createSection = Effect.fn("Roster.createSection")(function* (
      name: string,
      botId: BotId | null,
    ) {
      const commandId = yield* actions.commandId;
      return yield* connection
        .call((client) =>
          client["section.create"](
            botId === null ? { commandId, name } : { commandId, name, botId },
          ),
        )
        .pipe(Effect.exit, Effect.map(intentResult));
    });

    const updateSection = Effect.fn("Roster.updateSection")(function* (
      sectionId: SectionId,
      changes: SectionChanges,
    ) {
      const commandId = yield* actions.commandId;
      return yield* connection
        .call((client) => client["section.update"]({ commandId, sectionId, ...changes }))
        .pipe(Effect.exit, Effect.map(intentResult));
    });

    const deleteSection = Effect.fn("Roster.deleteSection")(function* (sectionId: SectionId) {
      const commandId = yield* actions.commandId;
      return yield* connection
        .call((client) => client["section.delete"]({ commandId, sectionId }))
        .pipe(Effect.exit, Effect.map(intentResult));
    });

    return Roster.of({
      state,
      sections,
      conversationMentions,
      quotes,
      quoteComments,
      pages,
      screenRecordings,
      formsRooms,
      recordingTranscripts,
      themes,
      themesOn: Effect.fn("Roster.themesOn")(function* (client: J3RpcClient) {
        const last = yield* waitFor(snapshotOf, (now) => now?.client === client);
        return last?.themes === true;
      }),
      sharedBrowser,
      sharedBrowserOn: Effect.fn("Roster.sharedBrowserOn")(function* (client: J3RpcClient) {
        const last = yield* waitFor(snapshotOf, (now) => now?.client === client);
        return last?.sharedBrowser === true;
      }),
      bookmarks,
      bookmarksOn: Effect.fn("Roster.bookmarksOn")(function* (client: J3RpcClient) {
        const last = yield* waitFor(snapshotOf, (now) => now?.client === client);
        return last?.bookmarks === true;
      }),
      readingList,
      readingListOn: Effect.fn("Roster.readingListOn")(function* (client: J3RpcClient) {
        const last = yield* waitFor(snapshotOf, (now) => now?.client === client);
        return last?.readingList === true;
      }),
      tabGroups,
      tabGroupsOn: Effect.fn("Roster.tabGroupsOn")(function* (client: J3RpcClient) {
        const last = yield* waitFor(snapshotOf, (now) => now?.client === client);
        return last?.tabGroups === true;
      }),
      telegram,
      telegramOn: Effect.fn("Roster.telegramOn")(function* (client: J3RpcClient) {
        const last = yield* waitFor(snapshotOf, (now) => now?.client === client);
        return last?.telegram === true;
      }),
      loginMatchesOn: Effect.fn("Roster.loginMatchesOn")(function* (client: J3RpcClient) {
        const last = yield* waitFor(snapshotOf, (now) => now?.client === client);
        return last?.loginMatches === true;
      }),
      t3CodeOn: Effect.fn("Roster.t3CodeOn")(function* (client: J3RpcClient) {
        const last = yield* waitFor(snapshotOf, (now) => now?.client === client);
        return last?.t3Code === true;
      }),
      personLogins,
      siteSignIns,
      passwordCheckup,
      addresses,
      addressesOn: Effect.fn("Roster.addressesOn")(function* (client: J3RpcClient) {
        const last = yield* waitFor(snapshotOf, (now) => now?.client === client);
        return last?.addresses === true;
      }),
      cards,
      cardsOn: Effect.fn("Roster.cardsOn")(function* (client: J3RpcClient) {
        const last = yield* waitFor(snapshotOf, (now) => now?.client === client);
        return last?.cards === true;
      }),
      computers,
      screenRuns,
      apps,
      appsOn: Effect.fn("Roster.appsOn")(function* (client: J3RpcClient) {
        const last = yield* waitFor(snapshotOf, (now) => now?.client === client);
        return last?.apps === true;
      }),
      messageSearch,
      freeAnswers,
      searchMessages,
      pins,
      arrangePins,
      stop,
      stopRoom,
      forceStop,
      forceStopRoom,
      placeBot,
      markRead,
      markUnread,
      createSection,
      updateSection,
      deleteSection,
    });
  }),
);
