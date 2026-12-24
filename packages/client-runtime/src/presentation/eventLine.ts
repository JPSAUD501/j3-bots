// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type BotAppEntry,
  type BotAppId,
  type BotId,
  type ConnectorAppEntry,
  type Entry,
  type EventRoutineChangeEntry,
  type EntryId,
  type HandoffEntry,
  type MessageEntry,
  type NoticeEntry,
  type PairBotIds,
  pairBotIds,
  type RoomId,
  type RoutineChangeEntry,
  type RoutineId,
  type ScreenRunEntry,
  type WatchRoutineChangeEntry,
  type WorkFoldEntry,
} from "@j3-bots/contracts";
import { millisBetween } from "./time.ts";

/** A notice of one kind, with its notice narrowed to that kind. */
type NoticeOf<Tag extends NoticeEntry["notice"]["_tag"]> = NoticeEntry & {
  readonly notice: Extract<NoticeEntry["notice"], { readonly _tag: Tag }>;
};

/**
 * A routine whose trigger is a connector's event or a watch: changed in a
 * way only such routines are, the trigger stopped, or in a way this client
 * does not know.
 */
type OutsideRoutineChange = EventRoutineChangeEntry | WatchRoutineChangeEntry;

/**
 * A routine created or changed, as the routine lines tell it: one of J3
 * Bots' own triggers, a connector's event or a page watch, with a change
 * every kind shares.
 */
export type RoutineChange =
  | RoutineChangeEntry
  | (OutsideRoutineChange & { readonly change: RoutineChangeEntry["change"] });

/** Routine changes of one kind by one author, one per routine, oldest first. */
export type RoutineChanges = readonly [RoutineChange, ...RoutineChange[]];

/**
 * Something that happened, which the timeline reports in one quiet line
 * rather than a card: nothing in it waits on the operator. What the operator
 * must answer, allow, give or sign in to stays a card, and so does a notice
 * of something that stopped, which may offer Try again.
 *
 * - `teammates`: messages between this bot and its teammates, either way,
 *   with nothing else between them (`TeammateRun`); the line opens the
 *   teammate conversation, or a chooser when there are several.
 * - `routines`: one routine, or several in a row, created or changed alike;
 *   the line opens the routine, or lists them (`joinEventLines`).
 * - `routine-paused`: J3 Bots paused a routine it could not read; the line
 *   opens it, to be edited.
 * - `event-routine`: J3 Bots stopped listening for a routine's event or
 *   watching its page, or such a routine changed in a way this client does
 *   not know; the line opens the routine.
 * - `operator-named`: a bot saved the name the operator asked to be called by.
 * - `look-changed`: a bot changed this teammate's name, title or avatar.
 * - `team`: a bot started a room on the operator's word (`room-started`), or
 *   made this bot for one (`made-for-room`); the line opens the room.
 * - `app-version`: a bot published a later version of an app (decision
 *   0131), with what changed; the line opens the app's versions. Version 1 is
 *   the app itself, drawn where it was published (`EntryPlace` `app`).
 * - `pins`: a bot changed the Pinned strip (decision 0132).
 * - `member-joined`: the operator put a bot in this room with a gesture, and
 *   its Undo passed (decision 0188).
 * - `room-named`: a member gave the room the operator formed its name.
 * - `extension-site`: a bot turned an extension off or on again for a site,
 *   which holds for the operator's tabs of that site too (decision 0129).
 * - `screen-runs`: the bot is on the person's own screen, or was, once or
 *   several times in a row, and for how long (decision 0192).
 */
export type EventLine =
  | { readonly _tag: "teammates"; readonly run: TeammateRun }
  | { readonly _tag: "routines"; readonly changes: RoutineChanges }
  | { readonly _tag: "routine-paused"; readonly entry: NoticeOf<"routine-paused"> }
  | { readonly _tag: "event-routine"; readonly entry: OutsideRoutineChange }
  | { readonly _tag: "operator-named"; readonly entry: NoticeOf<"operator-named"> }
  | { readonly _tag: "look-changed"; readonly entry: NoticeOf<"look-changed"> }
  | {
      readonly _tag: "team";
      readonly entry: NoticeOf<"room-started" | "made-for-room" | "room-paused">;
    }
  | { readonly _tag: "app-version"; readonly entry: BotAppEntry }
  | { readonly _tag: "pins"; readonly entry: NoticeOf<"pins-changed"> }
  | { readonly _tag: "member-joined"; readonly entry: NoticeOf<"member-joined"> }
  | { readonly _tag: "room-named"; readonly entry: NoticeOf<"room-named"> }
  | { readonly _tag: "extension-site"; readonly entry: NoticeOf<"extension-site"> }
  | { readonly _tag: "screen-runs"; readonly runs: ScreenRuns };

/** Times in a row the bot was on the person's screen, oldest first. */
export type ScreenRuns = readonly [ScreenRunEntry, ...ScreenRunEntry[]];

/**
 * How long the bot may have been off the screen, in ms, for its next time there
 * to join the line: a day with its breaks is one line.
 */
const SCREEN_RUNS_APART = 6 * 60 * 60_000;

/** Every entry that is neither a message nor a turn's work. */
export type NonMessageEntry = Exclude<Entry, MessageEntry | WorkFoldEntry | ConnectorAppEntry>;

/**
 * A routine with several steps that a bot made or changed (decision 0080):
 * drawn as its track at rest, which reads it back, rather than as a line.
 * Its trigger is one of J3 Bots' own, a connector's event or a page watch.
 */
export type TrackChangeEntry = (
  | RoutineChangeEntry
  | (OutsideRoutineChange & { readonly change: RoutineChangeEntry["change"] })
) & {
  readonly change: "created" | "updated";
  readonly steps: NonNullable<RoutineChangeEntry["steps"]>;
};

/**
 * What the bot asks of the operator, a notice of something that stopped, or
 * a routine's track: drawn as a card.
 */
export type CardEntry =
  | Exclude<
      NonMessageEntry,
      HandoffEntry | RoutineChangeEntry | OutsideRoutineChange | BotAppEntry | ScreenRunEntry
    >
  | TrackChangeEntry;

const isTrackChange = (entry: RoutineChange): entry is TrackChangeEntry =>
  entry.steps !== undefined && (entry.change === "created" || entry.change === "updated");

/** The other bot of a teammate message: the recipient of one sent, the sender of one received. */
export function handoffPeer(entry: HandoffEntry): BotId {
  return entry.direction === "sent" ? entry.recipientId : entry.author.botId;
}

/** The bot whose conversation a teammate message is in. */
const ownerOf = (entry: HandoffEntry): BotId =>
  entry.direction === "sent" ? entry.author.botId : entry.recipientId;

/** One teammate a run of messages was with, and where their conversation opens. */
export interface TeammateRunPair {
  readonly peer: BotId;
  readonly botIds: PairBotIds;
  /** The run's first message with this teammate: the conversation opens at it. */
  readonly first: EntryId;
  /** How many of the run's messages were with this teammate. */
  readonly count: number;
}

/**
 * Consecutive teammate messages in one bot's conversation, with nothing else
 * between them, which the conversation tells in one line ("Talked with Wren
 * · 3 messages").
 */
export interface TeammateRun {
  /** Oldest first. */
  readonly entries: readonly [HandoffEntry, ...HandoffEntry[]];
  /** Each teammate, in the order the run first met them. */
  readonly pairs: readonly [TeammateRunPair, ...TeammateRunPair[]];
  /** `sent` when the bot only wrote, `received` when it only heard, `both` otherwise. */
  readonly direction: "sent" | "received" | "both";
  /** Messages that never reached their teammate: `not-delivered` or `stopped`. */
  readonly undelivered: number;
}

/** The run `entries` make, oldest first. */
function teammateRun(entries: readonly [HandoffEntry, ...HandoffEntry[]]): TeammateRun {
  const [head, ...tail] = entries;
  const pairOf = (entry: HandoffEntry): TeammateRunPair => {
    const peer = handoffPeer(entry);
    return { peer, botIds: pairBotIds(ownerOf(entry), peer), first: entry.id, count: 1 };
  };
  const pairs: [TeammateRunPair, ...TeammateRunPair[]] = [pairOf(head)];
  for (const entry of tail) {
    const peer = handoffPeer(entry);
    const index = pairs.findIndex((pair) => pair.peer === peer);
    const known = pairs[index];
    if (known === undefined) pairs.push(pairOf(entry));
    else pairs[index] = { ...known, count: known.count + 1 };
  }
  const sent = entries.filter((entry) => entry.direction === "sent").length;
  return {
    entries,
    pairs,
    direction: sent === entries.length ? "sent" : sent === 0 ? "received" : "both",
    undelivered: entries.filter(
      (entry) => entry.state === "not-delivered" || entry.state === "stopped",
    ).length,
  };
}

/**
 * How an entry that is neither a message nor a turn's work is shown: in a
 * line, as a card, or for the first version of a bot's app as the app.
 */
export type EntryPlace =
  | { readonly _tag: "line"; readonly line: EventLine }
  | { readonly _tag: "card"; readonly entry: CardEntry }
  | { readonly _tag: "app"; readonly entry: BotAppEntry };

export function placeOf(entry: NonMessageEntry): EntryPlace {
  switch (entry._tag) {
    case "handoff":
      return { _tag: "line", line: { _tag: "teammates", run: teammateRun([entry]) } };
    case "routine-change":
      return isTrackChange(entry)
        ? { _tag: "card", entry }
        : { _tag: "line", line: { _tag: "routines", changes: [entry] } };
    case "event-routine-change":
    case "watch-routine-change": {
      const { change } = entry;
      if (change === "stopped" || change === "unknown") {
        return { _tag: "line", line: { _tag: "event-routine", entry } };
      }
      const known = { ...entry, change };
      return isTrackChange(known)
        ? { _tag: "card", entry: known }
        : { _tag: "line", line: { _tag: "routines", changes: [known] } };
    }
    case "notice": {
      const { notice } = entry;
      if (notice._tag === "routine-paused")
        return { _tag: "line", line: { _tag: "routine-paused", entry: { ...entry, notice } } };
      if (notice._tag === "operator-named")
        return { _tag: "line", line: { _tag: "operator-named", entry: { ...entry, notice } } };
      if (notice._tag === "look-changed")
        return { _tag: "line", line: { _tag: "look-changed", entry: { ...entry, notice } } };
      if (
        notice._tag === "room-started" ||
        notice._tag === "made-for-room" ||
        notice._tag === "room-paused"
      )
        return { _tag: "line", line: { _tag: "team", entry: { ...entry, notice } } };
      if (notice._tag === "member-joined")
        return { _tag: "line", line: { _tag: "member-joined", entry: { ...entry, notice } } };
      if (notice._tag === "room-named")
        return { _tag: "line", line: { _tag: "room-named", entry: { ...entry, notice } } };
      if (notice._tag === "pins-changed")
        return { _tag: "line", line: { _tag: "pins", entry: { ...entry, notice } } };
      if (notice._tag === "extension-site")
        return { _tag: "line", line: { _tag: "extension-site", entry: { ...entry, notice } } };
      return { _tag: "card", entry };
    }
    case "bot-app":
      return entry.app.version === 1
        ? { _tag: "app", entry }
        : { _tag: "line", line: { _tag: "app-version", entry } };
    case "screen-run":
      return { _tag: "line", line: { _tag: "screen-runs", runs: [entry] } };
    default:
      return { _tag: "card", entry };
  }
}

const sameAuthor = (a: RoutineChange, b: RoutineChange) =>
  a.author._tag === b.author._tag &&
  (a.author._tag !== "bot" || (b.author._tag === "bot" && a.author.botId === b.author.botId));

/**
 * Routine changes, with `next` joined to them, or null when it starts a line
 * of its own. Two ways join, both by the same author:
 *
 * - An edit folds into the change before it when that one created or edited
 *   the same routine: a bot setting up a routine leaves one line, not one for
 *   every save. The folded change names the routine as the edit saved it, and
 *   still reads as created when it began with the creation.
 * - A change of another routine, of the same kind as those before it, joins
 *   them: "3 routines created".
 */
function joinRoutines(changes: RoutineChanges, next: RoutineChange): RoutineChanges | null {
  const [first] = changes;
  const last = changes[changes.length - 1] ?? first;
  if (!sameAuthor(first, next)) return null;
  const folds =
    next.change === "updated" &&
    (last.change === "created" || last.change === "updated") &&
    last.routineId === next.routineId;
  if (folds) {
    const folded = { ...next, change: last.change };
    return changes.length === 1 ? [folded] : [first, ...changes.slice(1, -1), folded];
  }
  const joins =
    next.change === first.change && !changes.some((change) => change.routineId === next.routineId);
  return joins ? [...changes, next] : null;
}

function joinScreenRuns(runs: ScreenRuns, next: ScreenRuns): ScreenRuns | null {
  const { status } = runs[runs.length - 1] ?? runs[0];
  const apart = status._tag === "live" ? 0 : millisBetween(status.at, next[0].startedAt);
  return apart > SCREEN_RUNS_APART ? null : [...runs, ...next];
}

/**
 * The line `next` makes together with the line just before it, or null when
 * they stay two lines. `quiet` says a time stands between them, a quiet
 * stretch long enough to be shown. Two runs of teammate messages join, across
 * a time too: an exchange told in one line says nothing of its pauses. So do
 * the times the bot was on the person's screen, up to `SCREEN_RUNS_APART`. Routine
 * changes join (`joinRoutines`) when no time stands between them. Anything
 * else between two lines keeps them apart.
 */
export function joinEventLines(last: EventLine, next: EventLine, quiet: boolean): EventLine | null {
  if (last._tag === "teammates" && next._tag === "teammates")
    return { _tag: "teammates", run: teammateRun([...last.run.entries, ...next.run.entries]) };
  if (last._tag === "screen-runs" && next._tag === "screen-runs") {
    const runs = joinScreenRuns(last.runs, next.runs);
    return runs === null ? null : { _tag: "screen-runs", runs };
  }
  if (last._tag !== "routines" || next._tag !== "routines" || quiet) return null;
  const joined = next.changes.reduce<RoutineChanges | null>(
    (changes, change) => (changes === null ? null : joinRoutines(changes, change)),
    last.changes,
  );
  return joined === null ? null : { _tag: "routines", changes: joined };
}

/** The newest entry a line tells: the one that keeps its place and that reading it reads through. */
export function latestOfLine(line: EventLine): NonMessageEntry {
  switch (line._tag) {
    case "teammates":
      return line.run.entries.reduce((latest, entry) =>
        entry.order > latest.order ? entry : latest,
      );
    case "routines":
      return line.changes.reduce((latest, change) =>
        change.order > latest.order ? change : latest,
      );
    case "routine-paused":
    case "event-routine":
    case "operator-named":
    case "look-changed":
    case "team":
    case "app-version":
    case "pins":
    case "extension-site":
    case "member-joined":
    case "room-named":
      return line.entry;
    case "screen-runs":
      return line.runs.reduce((latest, run) => (run.order > latest.order ? run : latest));
  }
}

/**
 * What tapping a line opens: the teammate conversation, at the run's first
 * message with that teammate (`TeammatePairs` reveals it); the teammates of a
 * run with several, to pick one; the routine; the routines of a line that
 * tells several, to pick one; the times on the person's screen, when it tells
 * several; the room a team line names; an app's versions,
 * for a line that says one was published; or nothing, for a
 * line with nothing more to show, such as a deleted routine's.
 */
export type EventLineOpens =
  | { readonly _tag: "pair"; readonly pair: TeammateRunPair }
  | { readonly _tag: "pairs"; readonly pairs: TeammateRun["pairs"] }
  | { readonly _tag: "routine"; readonly routineId: RoutineId }
  | { readonly _tag: "routines"; readonly changes: RoutineChanges }
  | { readonly _tag: "screen-runs"; readonly runs: ScreenRuns }
  | { readonly _tag: "room"; readonly roomId: RoomId }
  | { readonly _tag: "app-versions"; readonly appId: BotAppId }
  | null;

/** Where a line is read, which decides whether a team line opens its room. */
export interface LineSetting {
  /** The room the timeline shows; null in a bot's conversation. */
  readonly room: RoomId | null;
  /** A room's name as it is now, or null once it is deleted (`PresentationContext.roomName`). */
  readonly roomName: (id: RoomId) => string | null;
}

export function eventLineOpens(line: EventLine, setting: LineSetting): EventLineOpens {
  switch (line._tag) {
    case "teammates": {
      const [only, ...rest] = line.run.pairs;
      return rest.length > 0
        ? { _tag: "pairs", pairs: line.run.pairs }
        : { _tag: "pair", pair: only };
    }
    case "routines": {
      const [only, ...rest] = line.changes;
      if (rest.length > 0) return { _tag: "routines", changes: line.changes };
      return only.change === "deleted" ? null : { _tag: "routine", routineId: only.routineId };
    }
    case "routine-paused":
      return { _tag: "routine", routineId: line.entry.notice.routineId };
    case "event-routine":
      return { _tag: "routine", routineId: line.entry.routineId };
    case "operator-named":
    case "look-changed":
    case "pins":
    case "extension-site":
    case "member-joined":
    case "room-named":
      return null;
    case "screen-runs":
      return line.runs.length > 1 ? { _tag: "screen-runs", runs: line.runs } : null;
    case "app-version":
      return { _tag: "app-versions", appId: line.entry.app.appId };
    case "team": {
      // A deleted room has nothing to open, and the room's own line is already there.
      const { roomId } = line.entry.notice;
      return setting.roomName(roomId) === null || setting.room === roomId
        ? null
        : { _tag: "room", roomId };
    }
  }
}
