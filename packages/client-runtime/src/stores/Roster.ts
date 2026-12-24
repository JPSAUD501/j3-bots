// SPDX-License-Identifier: AGPL-3.0-or-later
import type {
  BotAppId,
  BotId,
  EntryOrder,
  EntryTarget,
  MessageSearchPage,
  Pins,
  RoomId,
  RosterItem,
  RosterItemKey,
  RosterSnapshot,
  RosterVersion,
  Section,
} from "@j3-bots/contracts";
import { type CommandError, pinKeyText, SectionId } from "@j3-bots/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as Base64Url from "effect/encoding/Base64Url";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { Connection, type J3RpcClient, type NotPaired } from "../connection/Connection.ts";
import { Actions, changeResult, type IntentResult, intentResult } from "../intents/Actions.ts";
import { targetKey } from "../presentation/targetKey.ts";
import { Cell, type Readable, waitFor } from "../Store.ts";
import { Conversations } from "./Conversations.ts";
import { LocalCache } from "./LocalCache.ts";
import { type Change, makePending } from "./pending.ts";
import {
  addSection,
  allowBrowser,
  arrangeStrip,
  type BotPlacement,
  changeSection,
  pinApp as pinnedApp,
  placeBot as placedBot,
  placeRoom,
  readThrough,
  removeBot,
  removeRoom,
  removeSection,
  type RoomChanges,
  roomPlaced,
  type RosterView,
  type SectionChanges,
  stopBot as botStopped,
  stopRoom as roomStopped,
  type Strip,
  unread,
} from "./rosterChanges.ts";
import { isStale, loading, markStale, type Synced } from "./synced.ts";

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

/**
 * Who the operator has and what each is doing, live. Items are in the
 * server's order. A change made here shows at once, offline too, in `state`,
 * `sections` and `pins`; it reaches the server once there is a socket, and
 * goes away again when the server refuses it.
 */
export class Roster extends Context.Service<
  Roster,
  {
    readonly state: Readable<Synced<ReadonlyArray<RosterItem>>>;
    /**
     * Whether the server says there is no bot and no room at all, which the
     * first run is for. A roster emptied by a deletion the server may still
     * refuse is not.
     */
    readonly noneYet: Readable<boolean>;
    /** Whether the server has yet to answer a change the operator would lose if the app closed now. */
    readonly saving: Readable<boolean>;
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
    /**
     * Whether the server lets a device hold a tab without a view of it
     * (`browserHolds`), as its latest roster snapshot says: only then does the
     * desktop's browser offer Wait for me.
     */
    readonly browserHolds: Readable<boolean>;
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
     * change is lost to another. It runs over a strip that holds the change
     * already too, and then changes nothing.
     */
    readonly arrangePins: (arrange: (pins: Pins) => Pins) => Effect.Effect<IntentResult>;
    /** Pins, hides, makes primary or moves the bot between sections. */
    readonly placeBot: (botId: BotId, placement: BotPlacement) => Effect.Effect<IntentResult>;
    /** Pins the app at the end of the strip, or unpins it, once `after`: what `BotApps` changed of it before. */
    readonly pinApp: (
      appId: BotAppId,
      pinned: boolean,
      after: Effect.Effect<unknown>,
    ) => Effect.Effect<IntentResult>;
    /** Whether the bot may use J3 Bots' browser, from its next turn. */
    readonly setBrowser: (botId: BotId, browser: boolean) => Effect.Effect<IntentResult>;
    /** Changes the room: the roster shows its pin, whether it is hidden, and its archiving at once. */
    readonly updateRoom: (roomId: RoomId, changes: RoomChanges) => Effect.Effect<IntentResult>;
    /** Deletes the bot, whose row leaves at once and comes back if the server refuses. */
    readonly deleteBot: (botId: BotId, deleteFiles: boolean) => Effect.Effect<IntentResult>;
    /** Deletes the room and everything said in it, as `deleteBot`. Its bots stay. */
    readonly deleteRoom: (roomId: RoomId) => Effect.Effect<IntentResult>;
    /**
     * Moves the operator's read mark in `target` forward to `through`, as they
     * asked: its latest entry as the roster previews it (`EntryPreview.order`).
     */
    readonly markRead: (target: EntryTarget, through: EntryOrder) => Effect.Effect<IntentResult>;
    /**
     * `markRead` as the operator sees the entry `through` in the conversation
     * on screen. A mark this window already sent, or one before it, is not
     * sent again until the server says `target` is unread, as after another
     * device marked it so. After `markUnread` here, what this window read is
     * not read again until the operator opens `target` again (`opened`).
     */
    readonly markSeen: (target: EntryTarget, through: EntryOrder) => Effect.Effect<void>;
    /** Makes the conversation or room unread again, from the last thing a bot said there. */
    readonly markUnread: (target: EntryTarget) => Effect.Effect<IntentResult>;
    /** The operator opens the conversation or room: what they see there is read, whatever they marked before. */
    readonly opened: (target: EntryTarget) => Effect.Effect<void>;
    /** An id for a section `createSection` is to make. */
    readonly newSectionId: Effect.Effect<SectionId>;
    /**
     * Adds a section after the others, with `botId` in it when given. It shows
     * at once as `sectionId`; a server that gives sections ids of its own
     * answers with another, which the section then goes by.
     */
    readonly createSection: (
      sectionId: SectionId,
      name: string,
      botId: BotId | null,
    ) => Effect.Effect<IntentResult<Section>>;
    readonly updateSection: (
      sectionId: SectionId,
      changes: SectionChanges,
    ) => Effect.Effect<IntentResult>;
    /** Deletes the section; its bots stay, in no section. */
    readonly deleteSection: (sectionId: SectionId) => Effect.Effect<IntentResult>;
    /**
     * Ends the bot's running work and cancels what it has not received yet. It
     * reads as stopping from here until the server says nothing is left to stop.
     */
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

/** What the server takes in order: where every bot and room stands, among the sections and in the strip. */
const ARRANGEMENT = "arrangement";

/** What a placement sets: the same fields of the same bot or room, so only the last of two waits to be sent. */
const placingOf = (key: string, placement: BotPlacement | RoomChanges) =>
  `${key} ${Object.keys(placement).toSorted().join(" ")}`;

/** The bot or room whose row shows whether `target` is read. */
const markedItem = (target: EntryTarget) =>
  target._tag === "room"
    ? keyOf({ _tag: "room", roomId: target.roomId })
    : keyOf({ _tag: "bot", botId: target.botId });

/** What the server behind one session serves, as its snapshot said. */
interface ServerSays {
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
}

export const layer = Layer.effect(
  Roster,
  Effect.gen(function* () {
    const connection = yield* Connection;
    const actions = yield* Actions;
    const conversations = yield* Conversations;
    const cache = yield* LocalCache;
    const random = yield* SecureRandom.SecureRandom;
    // The session whose snapshot came last, with what it said of what the server serves.
    const snapshotOf = new Cell<ServerSays | null>(null);
    const roster = yield* makePending<RosterView, J3RpcClient, NotPaired>({
      initial: { items: loading, sections: null, strip: null },
      connection,
      commandId: actions.commandId,
    });
    const { confirmed } = roster;
    const shown = <A>(read: (view: RosterView) => A): Readable<A> => ({
      get: () => read(roster.drawn.get()),
      subscribe: roster.drawn.subscribe,
    });
    const state = shown((view) => view.items);
    const sections = shown((view) => view.sections);
    const pins = shown((view) => view.strip?.pins ?? null);
    const noneYet: Readable<boolean> = {
      get: () => {
        const { items } = confirmed.get();
        return items._tag === "ready" && items.value.length === 0;
      },
      subscribe: confirmed.subscribe,
    };
    const conversationMentions = new Cell(false);
    const quotes = new Cell(false);
    const quoteComments = new Cell(false);
    const pages = new Cell(false);
    const screenRecordings = new Cell(false);
    const formsRooms = new Cell(false);
    const recordingTranscripts = new Cell(false);
    const themes = new Cell(false);
    const sharedBrowser = new Cell(false);
    const browserHolds = new Cell(false);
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

    /**
     * The version the roster stands at, as the frames applied last said, which
     * the next session resumes from (decision 0157); null while the roster
     * has none, as from a server that sends none.
     */
    let version: RosterVersion | null = null;

    /** What a frame says of the strip. */
    const stripOf = (frame: Pick<RosterSnapshot, "pins" | "pinsVersion">): Strip | null =>
      frame.pins === undefined ? null : { pins: frame.pins, version: frame.pinsVersion ?? 0 };

    /** Takes a whole roster: what the server serves, then the rows, the sections and the strip. */
    const takeSnapshot = (frame: RosterSnapshot, stale: boolean): RosterView => {
      conversationMentions.set(frame.conversationMentions === true);
      quotes.set(frame.quotes === true);
      quoteComments.set(frame.quoteComments === true);
      pages.set(frame.pages === true);
      screenRecordings.set(frame.screenRecordings === true);
      formsRooms.set(frame.formsRooms === true);
      recordingTranscripts.set(frame.recordingTranscripts === true);
      themes.set(frame.themes === true);
      sharedBrowser.set(frame.sharedBrowser === true);
      browserHolds.set(frame.browserHolds === true);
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
      return {
        items: { _tag: "ready", value: frame.items, stale },
        sections: frame.sections ?? null,
        strip: stripOf(frame),
      };
    };
    // The latest snapshot, which the device keeps with the items as they are now.
    let lastSnapshot: RosterSnapshot | null = null;
    const captureRoster = (): RosterSnapshot | null => {
      // Without the changes on their way, which the server may still refuse.
      const { items, sections: held, strip } = confirmed.get();
      if (lastSnapshot === null || items._tag === "loading") return null;
      const { version: _taken, ...whole } = lastSnapshot;
      return {
        ...whole,
        items: items.value,
        // The version the items stand at, read in the same step as them.
        ...(version === null ? {} : { version }),
        ...(held === null ? {} : { sections: held }),
        ...(strip === null ? {} : { pins: strip.pins, pinsVersion: strip.version }),
      };
    };

    /**
     * Takes a frame that stands for the whole roster, with the items it makes
     * (`items`): what it says besides them, and that the server behind
     * `client` says so.
     */
    const takeWhole = (client: J3RpcClient, frame: RosterSnapshot): RosterView => {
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
      cache.keepRoster(captureRoster);
      return takeSnapshot(frame, false);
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
          if (kept === null || confirmed.get().items._tag !== "loading") return;
          lastSnapshot = kept;
          version = kept.version ?? null;
          roster.confirm(() => takeSnapshot(kept, true));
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
        confirmed.get().items._tag === "ready" &&
        version !== null
          ? { after: version }
          : null,
      ),
    );

    /**
     * How far this window read, by `targetKey`, and whether seeing that again
     * is a read the server needs (`again`). They go with the pairing, whose
     * entries they name.
     */
    const reads = new Map<string, { readonly through: EntryOrder; readonly again: boolean }>();
    /** The next time the operator sees what this window read of `key`, it is read once more. */
    const readOnceMore = (key: string) => {
      const read = reads.get(key);
      if (read !== undefined) reads.set(key, { ...read, again: true });
    };
    /**
     * What this window marked unread and has not opened since, by `targetKey`:
     * the conversation may still be on screen, and would read again what the
     * operator just marked.
     */
    const leftUnread = new Set<string>();
    yield* Effect.acquireRelease(
      Effect.sync(() =>
        connection.pairing.subscribe(() => {
          reads.clear();
          leftUnread.clear();
        }),
      ),
      (stop) => Effect.sync(stop),
    );
    /**
     * What the server counts unread may be what this window read before and
     * another device marked unread since: its next read goes out again.
     */
    const forgetReads = (items: ReadonlyArray<RosterItem>) => {
      const forget = (target: EntryTarget) => {
        const key = targetKey(target);
        if (!leftUnread.has(key)) readOnceMore(key);
      };
      for (const item of items) {
        if (item.unread) forget(targetOf(item));
        if (item._tag === "bot" && item.telegram?.unread === true) {
          forget({ _tag: "telegram", botId: item.bot.id });
        }
      }
    };

    yield* connection
      .eachSession((client) =>
        roster
          .follow(
            client,
            Stream.unwrap(Effect.map(resumeFrom, (after) => client["roster.subscribe"](after))),
            (frame, current) => {
              // Before the roster shows it, so a read the operator makes on
              // seeing it is never dropped.
              forgetReads(frame._tag === "snapshot" ? frame.items : frame.upsert);
              if (frame._tag === "snapshot") return takeWhole(client, frame);
              const { items } = current;
              // Asked for only with a roster to resume or to change.
              if (items._tag === "loading") return current;
              const value = merged(items.value, frame);
              if (frame._tag === "resumed") {
                const { _tag, upsert: _upsert, remove: _remove, ...whole } = frame;
                return takeWhole(client, { ...whole, _tag: "snapshot", items: value });
              }
              if (frame.version !== undefined) version = frame.version;
              cache.keepRoster(captureRoster);
              return {
                items: { ...items, value },
                sections: frame.sections ?? current.sections,
                strip: stripOf(frame) ?? current.strip,
              };
            },
          )
          .pipe(
            Effect.ensuring(
              Effect.sync(() =>
                roster.confirm((current) => {
                  const items = markStale(current.items);
                  return items === current.items ? current : { ...current, items };
                }),
              ),
            ),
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

    const searchMessages = Effect.fn("Roster.searchMessages")(function* (
      query: string,
      offset: number,
    ) {
      return yield* connection
        .call((client) => client["messages.search"]({ query, offset }))
        .pipe(Effect.exit, Effect.map(intentResult));
    });

    /** Makes a change to the roster. */
    const change = <R>(
      made: Change<RosterView, J3RpcClient, R, CommandError>,
    ): Effect.Effect<IntentResult> => changeResult(roster.run(made));

    const stopping = (force: boolean) =>
      Effect.fn("Roster.stop")((botId: BotId) => {
        const key = `${keyOf({ _tag: "bot", botId })} stop`;
        return change({
          about: [key],
          sets: key,
          apply: botStopped(botId, force),
          send: (client, commandId) =>
            client[force ? "bot.forceStop" : "bot.stop"]({ commandId, botId }),
        });
      });
    const stop = stopping(false);
    const forceStop = stopping(true);

    const roomStopping = (force: boolean) =>
      Effect.fn("Roster.stopRoom")((roomId: RoomId) => {
        const key = `${keyOf({ _tag: "room", roomId })} stop`;
        return change({
          about: [key],
          sets: key,
          apply: roomStopped(roomId, force),
          send: (client, commandId) =>
            client[force ? "room.forceStop" : "room.stop"]({ commandId, roomId }),
        });
      });
    const stopRoom = roomStopping(false);
    const forceStopRoom = roomStopping(true);

    /**
     * The sections a server made by an id of its own, by the one they were
     * shown by here: a server that predates `section.create`'s `sectionId`
     * does. What was asked of the one meanwhile is asked of the other.
     */
    const madeAs = new Map<SectionId, SectionId>();
    const sectionOf = (id: SectionId) => madeAs.get(id) ?? id;

    const placeBot = Effect.fn("Roster.placeBot")((botId: BotId, placement: BotPlacement) => {
      const { sectionId } = placement;
      const asked = (): BotPlacement =>
        sectionId === undefined || sectionId === null
          ? placement
          : { ...placement, sectionId: sectionOf(sectionId) };
      return change({
        about: [ARRANGEMENT, keyOf({ _tag: "bot", botId })],
        sets: placingOf(keyOf({ _tag: "bot", botId }), placement),
        apply: (view) => placedBot(botId, asked())(view),
        send: (client, commandId) => client["bot.update"]({ commandId, botId, ...asked() }),
      });
    });

    const pinApp = Effect.fn("Roster.pinApp")((
      appId: BotAppId,
      pinned: boolean,
      after: Effect.Effect<unknown>,
    ) => {
      const key = pinKeyText({ _tag: "app", appId });
      return change({
        about: [ARRANGEMENT, key],
        sets: key,
        after,
        apply: pinnedApp(appId, pinned),
        send: (client, commandId) => client["app.update"]({ commandId, appId, pinned }),
      });
    });

    const setBrowser = Effect.fn("Roster.setBrowser")((botId: BotId, browser: boolean) => {
      const key = keyOf({ _tag: "bot", botId });
      return change({
        about: [key],
        sets: `${key} browser`,
        apply: (view) => (isStale(view.items) ? view : allowBrowser(botId, browser)(view)),
        send: (client, commandId) => client["bot.update"]({ commandId, botId, browser }),
        answered: () => allowBrowser(botId, browser),
      });
    });

    const updateRoom = Effect.fn("Roster.updateRoom")(function* (
      roomId: RoomId,
      changes: RoomChanges,
    ) {
      const key = keyOf({ _tag: "room", roomId });
      const now = yield* DateTime.now;
      return yield* change({
        about: [ARRANGEMENT, key],
        sets: placingOf(key, changes),
        apply: placeRoom(roomId, changes, now),
        send: (client, commandId) => client["room.update"]({ commandId, roomId, ...changes }),
        answered: (room) => roomPlaced(room, changes, now),
      });
    });

    /**
     * What deleting something is about: the arrangement too when that frees a
     * place in the strip, which a pin made after it may need.
     */
    const deletionOf = (key: string): ReadonlyArray<string> =>
      pins.get()?.some((pin) => pinKeyText(pin) === key) === true ? [ARRANGEMENT, key] : [key];

    const deleteBot = Effect.fn("Roster.deleteBot")(function* (botId: BotId, deleteFiles: boolean) {
      return yield* change({
        about: deletionOf(keyOf({ _tag: "bot", botId })),
        apply: removeBot(botId, yield* DateTime.now),
        send: (client, commandId) => client["bot.delete"]({ commandId, botId, deleteFiles }),
      });
    });

    const deleteRoom = Effect.fn("Roster.deleteRoom")((roomId: RoomId) =>
      change({
        about: deletionOf(keyOf({ _tag: "room", roomId })),
        apply: removeRoom(roomId),
        send: (client, commandId) => client["room.delete"]({ commandId, roomId }),
      }),
    );

    /** Arranges the strip as the server has it, again when another change to it came first. */
    const sendArranged = Effect.fnUntraced(function* (
      client: J3RpcClient,
      arrange: (pins: Pins) => Pins,
    ) {
      for (let attempt = 1; ; attempt++) {
        const { strip } = confirmed.get();
        // This socket's server went back to a release that does not order it.
        if (strip === null) return yield* Effect.die("The server does not order the Pinned strip");
        const sent: Strip = { pins: arrange(strip.pins), version: strip.version };
        // Another strip is another command.
        const commandId = yield* actions.commandId;
        const arranged = yield* client["pins.arrange"]({ commandId, ...sent }).pipe(
          Effect.as(true),
          Effect.catchTag("Conflict", (conflict) =>
            conflict.reason === "pins-stale" && attempt < ARRANGE_ATTEMPTS
              ? Effect.succeed(false)
              : Effect.fail(conflict),
          ),
        );
        if (arranged) return;
        // Arranged again from the strip that came first. The server is asked for it: one of
        // 0.29 or earlier does not tell that deleting something pinned changed the strip.
        yield* roster.readAgain;
      }
    });

    const arrangePins = Effect.fn("Roster.arrangePins")(function* (arrange: (pins: Pins) => Pins) {
      // A server that does not order the strip does not serve `pins.arrange`.
      if (confirmed.get().strip === null) {
        return { _tag: "failed", failure: { _tag: "unexpected" } } as const;
      }
      return yield* change({
        about: [ARRANGEMENT],
        apply: arrangeStrip(arrange),
        send: (client) => sendArranged(client, arrange),
      });
    });

    const markRead = Effect.fn("Roster.markRead")(function* (
      target: EntryTarget,
      through: EntryOrder,
    ) {
      const key = targetKey(target);
      leftUnread.delete(key);
      const read = { through, again: false };
      reads.set(key, read);
      const result = yield* change({
        about: [markedItem(target)],
        sets: `read ${key}`,
        apply: readThrough(target, through),
        send: (client) => client["entries.markRead"]({ target, through }),
        passing: true,
      });
      if (result._tag === "failed" && reads.get(key) === read) readOnceMore(key);
      return result;
    });

    const markSeen = Effect.fn("Roster.markSeen")(function* (
      target: EntryTarget,
      through: EntryOrder,
    ) {
      const key = targetKey(target);
      const read = reads.get(key);
      if (read !== undefined && !read.again && through <= read.through) return;
      yield* markRead(target, through);
    });

    const markUnread = Effect.fn("Roster.markUnread")((target: EntryTarget) => {
      const key = targetKey(target);
      leftUnread.add(key);
      // A roster that still said unread may have come after this window read it.
      const read = reads.get(key);
      if (read !== undefined) reads.set(key, { ...read, again: false });
      return change({
        about: [markedItem(target)],
        sets: `read ${key}`,
        apply: unread(target),
        send: (client, commandId) => client["entries.markUnread"]({ commandId, target }),
      });
    });

    const opened = Effect.fn("Roster.opened")((target: EntryTarget) =>
      Effect.sync(() => {
        const key = targetKey(target);
        if (leftUnread.delete(key)) readOnceMore(key);
      }),
    );

    const newSectionId = random
      .randomBytes(16)
      .pipe(Effect.map((bytes) => SectionId.make(`section_${Base64Url.encode(bytes)}`)));

    const createSection = Effect.fn("Roster.createSection")(
      (sectionId: SectionId, name: string, botId: BotId | null) =>
        roster
          .run({
            about: botId === null ? [ARRANGEMENT] : [ARRANGEMENT, keyOf({ _tag: "bot", botId })],
            apply: addSection({ id: sectionId, name }, botId),
            send: (client, commandId) =>
              client["section.create"]({
                commandId,
                sectionId,
                name,
                ...(botId === null ? {} : { botId }),
              }).pipe(
                Effect.tap((made) =>
                  Effect.sync(() => {
                    if (made.id !== sectionId) madeAs.set(sectionId, made.id);
                  }),
                ),
              ),
            answered: (section) => addSection(section, botId),
          })
          .pipe(
            // It sets nothing another change could set in its place.
            Effect.catchTag("Superseded", Effect.die),
            Effect.exit,
            Effect.map(intentResult),
          ),
    );

    const updateSection = Effect.fn("Roster.updateSection")((
      sectionId: SectionId,
      changes: SectionChanges,
    ) => {
      const { before } = changes;
      const asked = (): SectionChanges =>
        before === undefined || before === null
          ? changes
          : { ...changes, before: sectionOf(before) };
      return change({
        about: [ARRANGEMENT],
        apply: (view) => changeSection(sectionOf(sectionId), asked())(view),
        send: (client, commandId) =>
          client["section.update"]({ commandId, sectionId: sectionOf(sectionId), ...asked() }),
      });
    });

    const deleteSection = Effect.fn("Roster.deleteSection")((sectionId: SectionId) =>
      change({
        about: [ARRANGEMENT],
        apply: (view) => removeSection(sectionOf(sectionId))(view),
        send: (client, commandId) =>
          client["section.delete"]({ commandId, sectionId: sectionOf(sectionId) }),
      }),
    );

    return Roster.of({
      state,
      noneYet,
      saving: roster.unsaved,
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
      browserHolds,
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
      pinApp,
      setBrowser,
      updateRoom,
      deleteBot,
      deleteRoom,
      markRead,
      markSeen,
      markUnread,
      opened,
      newSectionId,
      createSection,
      updateSection,
      deleteSection,
    });
  }),
);
