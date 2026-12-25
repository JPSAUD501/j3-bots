// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The sample team as a shell source that responds: messages are added, cards
 * are decided, bots answer after a moment. A stand-in for the client runtime
 * in development only; nothing here reaches a server.
 */
import type { BotCardIntents } from "../components/BotCard";
import type { ProviderActions } from "../components/ProviderFix";
import type {
  Draft,
  DraftFile,
  SecretsHandle,
  SecretsView,
  SettingsSaves,
} from "@j3-bots/client-runtime";
import {
  applyConnectorChange,
  type ConnectorsPlace,
  fittedMarks,
  hasDefaultModel,
  inPair,
  insertMarks,
  placedMessage,
  providerGate,
  quotedAt,
  reactionsWith,
  rewrittenQuotes,
  ROOM_MEMBERS,
  sentQuotes,
  showsImage,
  unpagedAt,
  unquotedAt,
  withoutMarks,
} from "@j3-bots/client-runtime/presentation";
import type { SettingsAsked } from "../components/settings/place";
import {
  type AppTarget,
  type Attachment,
  AttachmentId,
  type BotAppSummary,
  BotId,
  EntryId,
  Invalid,
  MESSAGE_SEARCH_PAGE,
  type MessageSearchHit,
  ModelId,
  PairingCode,
  ProviderId,
  SectionId,
  ServerOrigin,
  type Bot,
  type BotState,
  type Connector,
  type Skill,
  type EngineStatus,
  type Entry,
  type EntryTarget,
  type Mentions,
  type PairBotIds,
  type NoticeEntry,
  type PinKey,
  pinKeyText,
  type Pins,
  type Room,
  RoomId,
  ROOM_UNDO_SECONDS,
  type RosterItem,
  type Section,
  type TeammateMessage,
  type ThemeLibrary,
  type BrowserTabWhere,
} from "@j3-bots/contracts";
import { freeAvatar } from "@j3-bots/design-tokens";
import * as DateTime from "effect/DateTime";
import { useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { ClockProvider } from "../app/clock";
import { useI18n } from "../app/context";
import { documentKind } from "@j3-bots/client-runtime/documents";
import { AttachmentImagesProvider, type ImageSource } from "../components/attachmentImages";
import { galleryImage } from "./workImages";
import { ConnectorsDialog } from "../components/connectors/ConnectorsDialog";
import { ImageViewer } from "../components/ImageViewer";
import { DocumentsProvider } from "../components/documents/documents";
import { DocumentViewer } from "../components/documents/DocumentViewer";
import { sampleDocumentBytes } from "./sampleDocuments";
import type { ShellData, ShellIntents } from "../shell/data";
import type { TeamIntents } from "@j3-bots/client-runtime/teamDrag";
import type { SearchMessages } from "@j3-bots/client-runtime/react";
import { sampleConnectorAppAccess } from "./sampleConnectorApps";
import { sampleBotApps, sampleBotAppServer } from "./sampleBotApps";
import { ShellSourceProvider, type ShellSource } from "../shell/source";
import { ordered, rowOf, type DraftEntry } from "./entries";
import { ids, SAMPLE_NOW, sampleTeam, type SampleTeam } from "./sample";
import { sampleLicenses } from "./sampleLicenses";
import { sampleSentEvents } from "./usageData";
import { sampleBrowser } from "./sampleBrowser";
import { sampleSecrets, sampleSecretsIntents } from "./sampleSecrets";
import { sampleTelegramIntents } from "./sampleTelegram";
import { sampleVoice } from "./sampleVoice";
import { galleryVariants } from "./variants";
import {
  SAMPLE_ASKED_CONNECTOR,
  sampleConnectors,
  sampleConnectorsIntents,
  sampleOwnAppSetup,
  samplePromptIntents,
} from "./sampleConnectors";
import { sampleSkills, sampleSkillsIntents } from "./sampleSkills";
import { sampleTrackCommand } from "./sampleRoutineTrack";
import { sampleLook, sampleThemeLibrary, sampleThemesIntents } from "./sampleThemes";
import { whatsNewViews } from "./updates";

interface State extends Omit<SampleTeam, "bots" | "room" | "attachments"> {
  /** Cards whose answer is on its way, as it would be to a server. */
  readonly inFlight: ReadonlySet<EntryId>;
  /** Each conversation's unsent text and files, by `keyOf`. */
  readonly drafts: Readonly<Record<string, Draft>>;
  readonly repliesAside: Readonly<Record<string, EntryId>>;
  readonly settingsSaves: SettingsSaves;
  readonly settingsOpen: boolean;
  readonly settingsPlace: SettingsAsked | null;
  readonly connectors: ReadonlyArray<Connector>;
  readonly skills: ReadonlyArray<Skill>;
  /** The connectors screen, and what opened it; null while it is closed. */
  readonly connectorsOpening: ConnectorsPlace | null;
  readonly themes: ThemeLibrary;
  readonly apps: ReadonlyArray<BotAppSummary>;
  /** The Pinned strip, as the server orders it. */
  readonly pins: Pins;
}

/** The Pinned strip of a team that never arranged it: its pinned bots, rooms and apps, in that order. */
const firstPins = (roster: ReadonlyArray<RosterItem>, apps: ReadonlyArray<BotAppSummary>): Pins => [
  ...roster.flatMap((item): ReadonlyArray<PinKey> =>
    item._tag === "bot" && item.bot.pinned ? [{ _tag: "bot", botId: item.bot.id }] : [],
  ),
  ...roster.flatMap((item): ReadonlyArray<PinKey> =>
    item._tag === "room" && item.room.pinned ? [{ _tag: "room", roomId: item.room.id }] : [],
  ),
  ...apps.flatMap((app): ReadonlyArray<PinKey> =>
    app.pinned ? [{ _tag: "app", appId: app.id }] : [],
  ),
];

/** Pins `key` at the strip's end, or takes it out, as the server does. */
const withPin = (state: State, key: PinKey, pinned: boolean): State => {
  const text = pinKeyText(key);
  const rest = state.pins.filter((each) => pinKeyText(each) !== text);
  return { ...state, pins: pinned ? [...rest, key] : rest };
};

/** Provider actions as the gallery takes them: done at once, changing nothing. */
export const sampleProviderActions: ProviderActions = {
  recheck: () => Promise.resolve(true),
  update: () => Promise.resolve(true),
  install: () => Promise.resolve(true),
  cancelInstall: () => Promise.resolve(true),
  addAccount: () => Promise.resolve(true),
  setUpAccount: () => Promise.resolve(true),
  removeAccount: () => Promise.resolve(true),
};

const blankDraft: Draft = {
  text: "",
  mentions: [],
  quotes: [],
  pages: [],
  files: [],
  sending: false,
};

/**
 * How long a new bot takes to say hello, from its creation: the first run's
 * arrival plays for about three seconds, and the hello takes a few more, as a
 * model's first turn does, so its conversation shows the bot writing it.
 */
const OPENING_DELAY = 7000;

/** How long each message of the hello takes after the one before: the server's pause, about. */
const HELLO_PAUSE = 1800;

/** How long an answer to a card takes to arrive, so a second click has something to miss. */
const ANSWER_DELAY = 500;

const keyOf = (target: EntryTarget) => {
  switch (target._tag) {
    case "conversation":
      return `bot:${target.botId}`;
    case "room":
      return `room:${target.roomId}`;
    case "telegram":
      return `telegram:${target.botId}`;
  }
};
const itemKey = (item: RosterItem) =>
  item._tag === "bot" ? `bot:${item.bot.id}` : `room:${item.room.id}`;

/** Replaces one target's entries and keeps its roster row's last entry in step. */
function withEntries(
  state: State,
  key: string,
  update: (entries: ReadonlyArray<Entry>) => Entry[],
): State {
  const entries = update(state.entries[key] ?? []);
  return {
    ...state,
    entries: { ...state.entries, [key]: entries },
    roster: state.roster.map((item) =>
      itemKey(item) === key ? { ...item, ...rowOf(entries) } : item,
    ),
  };
}

/** Every bot of the roster, hidden ones too. */
const botsOf = (state: State): ReadonlyArray<Bot> =>
  state.roster.flatMap((item) => (item._tag === "bot" ? [item.bot] : []));

function updateEntry(state: State, entryId: EntryId, update: (entry: Entry) => Entry): State {
  const key = Object.keys(state.entries).find((k) =>
    state.entries[k]?.some((e) => e.id === entryId),
  );
  return key === undefined
    ? state
    : withEntries(state, key, (es) => es.map((e) => (e.id === entryId ? update(e) : e)));
}

function updateRoom(state: State, roomId: RoomId, update: (room: Room) => Room): State {
  return {
    ...state,
    roster: state.roster.map((item) =>
      item._tag === "room" && item.room.id === roomId ? { ...item, room: update(item.room) } : item,
    ),
  };
}

function updateBot(state: State, botId: BotId, update: (bot: Bot) => Bot): State {
  return {
    ...state,
    roster: state.roster.map((item) =>
      item._tag === "bot" && item.bot.id === botId ? { ...item, bot: update(item.bot) } : item,
    ),
  };
}

/** A notice of the system's, as the server writes one. */
const systemNotice = (notice: NoticeEntry["notice"]): DraftEntry => ({
  _tag: "notice",
  id: newId(),
  author: { _tag: "system" },
  createdAt: now(),
  notice,
  retryable: false,
});

/**
 * Bots put together with a gesture, as the server does it (decision 0188),
 * on the sample's clock: Undo for `ROOM_UNDO_SECONDS`, then each new member
 * at work in turn, the first naming a formed room, each saying what it brings.
 */
function sampleTeams(get: () => State, update: (change: (state: State) => State) => void) {
  let formed = 0;
  const timers = new Map<RoomId, Array<number>>();
  const later = (roomId: RoomId, ms: number, step: () => void) => {
    const timer = window.setTimeout(step, ms);
    timers.set(roomId, [...(timers.get(roomId) ?? []), timer]);
  };
  const forget = (roomId: RoomId) => {
    for (const timer of timers.get(roomId) ?? []) window.clearTimeout(timer);
    timers.delete(roomId);
  };
  const botOf = (botId: BotId) => botsOf(get()).find((bot) => bot.id === botId);
  const withFormation = (
    room: Room,
    change: (introducing: ReadonlyArray<BotId>) => ReadonlyArray<BotId>,
    naming?: boolean,
  ): Room =>
    room.status !== "active" || room.formation === undefined
      ? room
      : {
          ...room,
          formation: {
            introducing: change(room.formation.introducing),
            naming: naming ?? room.formation.naming,
          },
        };
  /** Wakes `members` of the room once Undo has passed, one after the other. */
  const build = (roomId: RoomId, members: ReadonlyArray<BotId>, how: "formed" | "joined") => {
    const undo = ROOM_UNDO_SECONDS * 1000;
    members.forEach((botId, index) => {
      const start = undo + index * 900;
      later(roomId, start, () =>
        update((s) => {
          const joined =
            how === "joined"
              ? withEntries(s, `room:${roomId}`, (entries) =>
                  appended(entries, systemNotice({ _tag: "member-joined", botId })),
                )
              : s;
          return updateBot(joined, botId, (bot) => ({
            ...bot,
            state: {
              _tag: "thinking",
              since: now(),
              stalled: false,
              typing: false,
              retrying: false,
            },
          }));
        }),
      );
      if (how === "formed" && index === 0) {
        later(roomId, start + 1300, () => {
          const bot = botOf(botId);
          const name = `${(bot?.profile.title || "Project").split(" ")[0]} crew`;
          update((s) =>
            withEntries(
              updateRoom(s, roomId, (room) =>
                withFormation({ ...room, name }, (all) => all, false),
              ),
              `room:${roomId}`,
              (entries) => appended(entries, systemNotice({ _tag: "room-named", botId, name })),
            ),
          );
        });
      }
      later(roomId, start + 2600 + index * 700, () => {
        const bot = botOf(botId);
        const brings = bot?.profile.title
          ? bot.profile.title.toLowerCase()
          : "a fresh pair of eyes";
        update((s) =>
          updateBot(
            updateRoom(
              withEntries(s, `room:${roomId}`, (entries) =>
                appended(
                  entries,
                  message({ _tag: "bot", botId }, `I bring ${brings}: that part is mine.`),
                ),
              ),
              roomId,
              (room) => withFormation(room, (all) => all.filter((id) => id !== botId)),
            ),
            botId,
            (one) => ({ ...one, state: { _tag: "idle" } }),
          ),
        );
      });
    });
  };
  const teams: TeamIntents = {
    form: (members, name) => {
      const room: Room = {
        id: RoomId.make(`formed-${++formed}`),
        name,
        status: "active",
        members,
        pinned: false,
        hidden: false,
        createdAt: now(),
        work: "none",
        forceStop: false,
        answering: [],
        memberWork: [],
        formation: { introducing: members, naming: true },
      };
      update((s) => ({
        ...s,
        roster: [
          { _tag: "room", room, lastEntry: null, lastActivityAt: room.createdAt, unread: false },
          ...s.roster,
        ],
      }));
      build(room.id, members, "formed");
      return Promise.resolve(room);
    },
    join: (roomId, botId) => {
      const found = get().roster.find(
        (item): item is Extract<RosterItem, { readonly _tag: "room" }> =>
          item._tag === "room" && item.room.id === roomId,
      );
      if (found === undefined || found.room.status !== "active") return Promise.resolve(null);
      const room: Room = { ...found.room, members: [...found.room.members, botId] };
      update((s) => updateRoom(s, roomId, () => room));
      build(roomId, [botId], "joined");
      return Promise.resolve(room);
    },
    undoForm: (roomId) => {
      forget(roomId);
      update((s) => ({
        ...s,
        roster: s.roster.filter((item) => !(item._tag === "room" && item.room.id === roomId)),
      }));
      return Promise.resolve(true);
    },
    undoJoin: (roomId, botId) => {
      forget(roomId);
      update((s) =>
        updateRoom(s, roomId, (room) => ({
          ...room,
          members: room.members.filter((id) => id !== botId),
        })),
      );
      return Promise.resolve("undone");
    },
  };
  return teams;
}

/** Marks the bot's conversation or the room read or unread, as the server would. */
function withUnread(state: State, target: AppTarget, unread: boolean): State {
  const key = keyOf(target);
  return {
    ...state,
    roster: state.roster.map((item) => (itemKey(item) === key ? { ...item, unread } : item)),
  };
}

/** `sections` with the one at `id` moved before `before`, or to the end. */
function placedSection(
  sections: ReadonlyArray<Section>,
  id: SectionId,
  before: SectionId | null,
): ReadonlyArray<Section> {
  const moving = sections.find((section) => section.id === id);
  if (moving === undefined) return sections;
  const others = sections.filter((section) => section.id !== id);
  const index = before === null ? -1 : others.findIndex((section) => section.id === before);
  return index === -1 ? [...others, moving] : others.toSpliced(index, 0, moving);
}

const setState = (botState: BotState) => (bot: Bot) => ({ ...bot, state: botState });
/** The bot at rest, its answer to the operator given. */
const answered = (bot: Bot): Bot => ({
  ...bot,
  state: { _tag: "idle" },
  moment: {
    finished: {
      at: now(),
      asked: true,
      worked: 0,
      count: bot.moment?.finished?.count ?? 0,
    },
    recovered: null,
  },
});

/** The bot waiting on a card, if any. */
const waitingOn = (state: State, entryId: EntryId) =>
  state.roster.flatMap((item) =>
    item._tag === "bot" && item.bot.state._tag === "waiting" && item.bot.state.entryId === entryId
      ? [item.bot.id]
      : [],
  )[0] ?? null;

// The sample's clock: its moment, moved on by the time since the page loaded.
const loadedAt = Date.now();
const now = () => DateTime.makeUnsafe(DateTime.toEpochMillis(SAMPLE_NOW) + Date.now() - loadedAt);
let created = 0;
const newId = () => EntryId.make(`local-${++created}`);
// The bytes of each file the operator attached here, which the sample keeps in place of a server.
const attached = new Map<AttachmentId, Blob>();

function message(
  author: Entry["author"],
  text: string,
  attachments: Extract<Entry, { _tag: "message" }>["attachments"] = [],
  mentions: Mentions = { _tag: "bots", ids: [] },
  attachmentOffsets?: ReadonlyArray<number>,
): DraftEntry {
  return {
    _tag: "message",
    id: newId(),
    author,
    createdAt: now(),
    text,
    attachments,
    ...(attachmentOffsets === undefined ? {} : { attachmentOffsets }),
    mentions,
    delivery: { _tag: "delivered" },
    commandId: null,
  };
}

/** `entries` with `draft` placed after the last of them. */
const appended = (entries: ReadonlyArray<Entry>, draft: DraftEntry): Entry[] => [
  ...entries,
  ...ordered([draft], (entries.at(-1)?.order ?? -1) + 1),
];

interface Store {
  readonly get: () => State;
  readonly update: (change: (state: State) => State) => void;
  readonly subscribe: (listener: () => void) => () => void;
}

function createStore(initial: State): Store {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    update: (change) => {
      state = change(state);
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** The sample with no bots yet: the first-run screen, with every provider as it is in the sample. */
const withoutBots = (state: State): State => ({
  ...state,
  roster: [],
  entries: {},
  routines: {},
  files: {},
  memory: {},
});

function sampleIntents(
  { get, update }: Store,
  secrets: SecretsHandle,
): Omit<ShellIntents, "connectorActions" | "skillActions"> {
  /** The bot thinks for a moment, then says `text` in `key`. */
  const replyLater = (botId: BotId, key: string, text: string) => {
    update((s) =>
      updateBot(
        s,
        botId,
        setState({
          _tag: "thinking",
          since: now(),
          stalled: false,
          typing: false,
          retrying: false,
        }),
      ),
    );
    window.setTimeout(() => {
      update((s) =>
        updateBot(
          withEntries(s, key, (es) => appended(es, message({ _tag: "bot", botId }, text))),
          botId,
          answered,
        ),
      );
    }, 1600);
  };
  /** Each room's latest round: a newer one, or a Stop, ends what an older one had left to do. */
  const rounds = new Map<RoomId, number>();
  const nextRound = (roomId: RoomId) => {
    const round = (rounds.get(roomId) ?? 0) + 1;
    rounds.set(roomId, round);
    return round;
  };
  /** The room's Stop: the sample's members work only for the room, so it ends whatever they run. */
  const stopSampleRoom = (roomId: RoomId) => {
    nextRound(roomId);
    update((s) => {
      const found = s.roster.find((i) => i._tag === "room" && i.room.id === roomId);
      const members = found?._tag === "room" ? found.room.members : [];
      return members.reduce(
        (next, botId) =>
          updateBot(next, botId, (bot) =>
            bot.state._tag === "thinking" || bot.state._tag === "working"
              ? setState({ _tag: "idle" })(bot)
              : bot,
          ),
        updateRoom(s, roomId, (room) =>
          room.status === "active"
            ? { ...room, work: "none", answering: [], forceStop: false }
            : room,
        ),
      );
    });
  };
  /**
   * A room message as the server takes one: the members it mentions start at
   * once, or every member when it mentions nobody or everyone. Those it
   * mentions, or everyone, each reply; with no mention the first two reply,
   * as if they had something to add, and the rest end without a word. The
   * room says who is still answering.
   */
  const roomRound = (roomId: RoomId, key: string, mentions: Mentions | undefined) => {
    const found = get().roster.find((i) => i._tag === "room" && i.room.id === roomId);
    if (found?._tag !== "room" || found.room.status !== "active") return;
    const round = nextRound(roomId);
    const members = found.room.members;
    const named = mentions?._tag === "bots" && mentions.ids.length > 0 ? mentions.ids : null;
    const woken = named ?? members;
    const speakers = named ?? (mentions?._tag === "everyone" ? members : members.slice(0, 2));
    const working = (botIds: ReadonlyArray<BotId>, state: BotState) => (s: State) =>
      botIds.reduce((next, botId) => updateBot(next, botId, setState(state)), s);
    /** The room with these members answering in it, or without them. */
    const answering = (s: State, change: (now: ReadonlyArray<BotId>) => ReadonlyArray<BotId>) =>
      updateRoom(s, roomId, (room) => {
        if (room.status !== "active") return room;
        const next = change(room.answering);
        return { ...room, work: next.length > 0 ? "running" : "none", answering: next };
      });
    /** These members' turns end, unless the round is over; `reply` is what one of them said. */
    const ends = (
      botIds: ReadonlyArray<BotId>,
      reply?: { readonly botId: BotId; readonly text: string },
    ) => {
      if (rounds.get(roomId) !== round) return;
      update((s) => {
        const said =
          reply === undefined
            ? s
            : withEntries(s, key, (es) =>
                appended(es, message({ _tag: "bot", botId: reply.botId }, reply.text)),
              );
        return answering(working(botIds, { _tag: "idle" })(said), (now) =>
          now.filter((id) => !botIds.includes(id)),
        );
      });
    };
    const replies = [
      "Noted. This is the sample team, so nothing really runs, but the message is here.",
      "I read it too, and I’ll pick up what is mine in it.",
      "Same here: I have it, and I’ll say so when there is more.",
    ] as const;
    // Those an earlier round left at work and this one does not wake stop with it.
    const left = found.room.answering.filter((id) => !woken.includes(id));
    update((s) =>
      answering(
        working(woken, {
          _tag: "thinking",
          since: now(),
          stalled: false,
          typing: false,
          retrying: false,
        })(working(left, { _tag: "idle" })(s)),
        () => woken,
      ),
    );
    window.setTimeout(() => ends(woken.filter((id) => !speakers.includes(id))), 1500);
    speakers.forEach((botId, index) => {
      const text = replies[index % replies.length] ?? replies[0];
      window.setTimeout(() => ends([botId], { botId, text }), 2500 * (index + 1));
    });
  };
  /** The bot waiting on a card carries on once the card is decided. */
  const resume = (entryId: EntryId, text: string) => {
    const botId = waitingOn(get(), entryId);
    if (botId !== null) replyLater(botId, `bot:${botId}`, text);
  };
  /** A command on an entry: in flight for a moment, then applied. */
  const inFlight = (entryId: EntryId, change: (entry: Entry) => Entry, then = () => {}) => {
    update((s) => ({ ...s, inFlight: new Set([...s.inFlight, entryId]) }));
    window.setTimeout(() => {
      update((s) => ({
        ...updateEntry(s, entryId, change),
        inFlight: new Set([...s.inFlight].filter((id) => id !== entryId)),
      }));
      then();
    }, ANSWER_DELAY);
  };
  /** An answer to a card; the bot that waited on it then carries on with `reply`. */
  const answer = (entryId: EntryId, change: (entry: Entry) => Entry, reply: string) =>
    inFlight(entryId, change, () => resume(entryId, reply));
  const nothing = () => {};
  const teams = sampleTeams(get, update);

  const changeDraft = (target: AppTarget, change: (draft: Draft) => Draft) =>
    update((s) => {
      const key = keyOf(target);
      return { ...s, drafts: { ...s.drafts, [key]: change(s.drafts[key] ?? blankDraft) } };
    });

  const openConnectors = (opening: ConnectorsPlace) =>
    // A screen put aside under Settings comes back as it was, with what opened it.
    update((s) => ({
      ...s,
      settingsOpen: false,
      connectorsOpening: s.connectorsOpening ?? opening,
    }));

  return {
    connectorApp: sampleConnectorAppAccess,
    botApps: sampleBotAppServer(
      () => get().apps,
      (appId, apply) =>
        update((s) => {
          const was = s.apps.find((app) => app.id === appId);
          if (was === undefined) return s;
          const next = apply(was);
          const apps =
            next === null
              ? s.apps.filter((app) => app.id !== appId)
              : s.apps.map((app) => (app.id === appId ? next : app));
          return withPin({ ...s, apps }, { _tag: "app", appId }, next?.pinned === true);
        }),
    ),
    arrangePins: (arrange) => update((s) => ({ ...s, pins: arrange(s.pins) })),
    teams,
    answerAppDelete: (entryId, remove) =>
      inFlight(entryId, (e) =>
        e._tag === "bot-app-delete" ? { ...e, status: remove ? "deleted" : "declined" } : e,
      ),
    answerExtension: (entryId, yes) =>
      inFlight(entryId, (e) =>
        e._tag === "browser-extension" ? { ...e, status: yes ? "done" : "declined" } : e,
      ),
    openConnectors,
    signInConnector: (entry) =>
      openConnectors({ _tag: "connector", connectorId: entry.connectorId, signIn: true }),
    routineCard: (entryId, _name, command) =>
      inFlight(entryId, (e) =>
        e._tag === "routine-run" ? { ...e, run: sampleTrackCommand(e.run, command) } : e,
      ),
    answerConnectorInput: (entryId, answer) =>
      inFlight(entryId, (e) =>
        e._tag === "connector-input"
          ? { ...e, status: { _tag: "answered", action: answer._tag } }
          : e,
      ),
    openConnectorPage: () => {},
    connectorAskSetup: sampleOwnAppSetup,
    // The sample adds nothing: a yes reads as added.
    allowConnectorAsk: (entryId) =>
      inFlight(entryId, (e) =>
        e._tag === "connector-ask"
          ? { ...e, status: { _tag: "added", connectorId: SAMPLE_ASKED_CONNECTOR } }
          : e,
      ),
    declineConnectorAsk: (entryId) =>
      inFlight(entryId, (e) =>
        e._tag === "connector-ask" ? { ...e, status: { _tag: "declined" } } : e,
      ),
    connectorPrompts: (botId) =>
      samplePromptIntents
        .prompts(botId)
        .then((result) => (result._tag === "done" ? result.value : null)),
    renderPrompt: (botId, prompt, given) =>
      samplePromptIntents
        .renderPrompt({
          botId,
          connectorId: prompt.connectorId,
          name: prompt.name,
          arguments: given,
        })
        .then((result) => (result._tag === "done" ? result.value : null)),
    setDraftText: (target, text, mentions, order) =>
      changeDraft(target, (draft) => {
        const files =
          order === undefined
            ? draft.files
            : order.flatMap((key) => draft.files.filter((file) => file.key === key));
        const { writing, quotes } = rewrittenQuotes(
          draft.quotes,
          draft.text,
          fittedMarks({ text, mentions }, files.length),
          order,
        );
        return { ...draft, ...writing, files, quotes };
      }),
    // Files are "uploaded" at once: the sample has no server to send them to.
    attachFiles: (target, picked, at) =>
      changeDraft(target, (draft) => {
        const placed = insertMarks(draft, at ?? draft.text.length, picked.length);
        return {
          ...draft,
          text: placed.text,
          mentions: placed.mentions,
          files: draft.files.toSpliced(
            placed.index,
            0,
            ...picked.map((file): DraftFile => {
              const id = AttachmentId.make(`local-file-${++created}`);
              attached.set(id, file);
              return {
                _tag: "ready",
                key: id,
                attachment: {
                  id,
                  name: file.name,
                  mediaType: file.type === "" ? "application/octet-stream" : file.type,
                  size: file.size,
                },
              };
            }),
          ),
        };
      }),
    detachFile: (target, key) =>
      changeDraft(target, (draft) => {
        const index = draft.files.findIndex((file) => file.key === key);
        return {
          ...draft,
          ...withoutMarks(draft, (mark) => mark === index),
          files: draft.files.filter((file) => file.key !== key),
        };
      }),
    quoteInDraft: (target, quote, at) => {
      const next = quotedAt(get().drafts[keyOf(target)] ?? blankDraft, quote, at);
      if (next === "full") return "full";
      changeDraft(target, () => next);
      return "added";
    },
    unquoteInDraft: (target, index) => changeDraft(target, (draft) => unquotedAt(draft, index)),
    unaskInDraft: (target, index) => changeDraft(target, (draft) => unpagedAt(draft, index)),
    restoreDraft: nothing,
    retryDrafts: () => Promise.resolve(true),
    dismissDraftOffer: nothing,
    setReplyAside: (target, after) =>
      update((s) => ({ ...s, repliesAside: { ...s.repliesAside, [keyOf(target)]: after } })),
    sendDraft: (target, addressing) => {
      const mentions =
        addressing !== undefined && "mentions" in addressing ? addressing.mentions : undefined;
      const named =
        addressing !== undefined && "conversationMentions" in addressing
          ? addressing.conversationMentions
          : [];
      const key = keyOf(target);
      const draft = get().drafts[key] ?? blankDraft;
      const { text, offsets, quotePlaces } = placedMessage(draft.text);
      const quotes = sentQuotes(draft.quotes, quotePlaces);
      const attachments = draft.files.flatMap((file) =>
        file._tag === "ready" ? [file.attachment] : [],
      );
      if (text === "" && attachments.length === 0) return;
      update((s) => ({
        ...withEntries(s, key, (es) =>
          appended(es, {
            ...message(
              { _tag: "operator" },
              text,
              attachments,
              mentions,
              attachments.length === 0 ? undefined : offsets,
            ),
            ...(named.length === 0 ? {} : { conversationMentions: named }),
            ...(quotes.length === 0 ? {} : { quotes }),
          }),
        ),
        drafts: { ...s.drafts, [key]: blankDraft },
      }));
      if (target._tag === "room") {
        roomRound(target.roomId, key, mentions);
        return;
      }
      replyLater(
        target.botId,
        key,
        "Noted. This is the sample team, so nothing really runs, but the message is here.",
      );
    },
    answerQuestion: (entryId, answers) =>
      answer(
        entryId,
        (e) => (e._tag === "question" ? { ...e, status: { _tag: "answered", answers } } : e),
        "Thanks, I’ll take it from here.",
      ),
    dismissQuestion: (entryId) =>
      answer(
        entryId,
        (e) => (e._tag === "question" ? { ...e, status: { _tag: "dismissed" } } : e),
        "Understood, I’ll leave it as it is.",
      ),
    decideApproval: (entryId, decision) =>
      answer(
        entryId,
        (e) => (e._tag === "approval" ? { ...e, status: { _tag: "decided", decision } } : e),
        decision === "deny"
          ? "Okay, I won’t run it."
          : "Done. Every invoice on staging has its total now.",
      ),
    // The value is dropped here: the sample has no engine to hand it to.
    provideSecret: (entryId) =>
      answer(
        entryId,
        (e) => (e._tag === "secret-request" ? { ...e, status: "provided" } : e),
        "Got it, searching trains now.",
      ),
    declineSecret: (entryId) =>
      answer(
        entryId,
        (e) => (e._tag === "secret-request" ? { ...e, status: "declined" } : e),
        "No problem. I’ll use the timetables the rail operators publish instead.",
      ),
    answerBrowserHelp: (entryId, outcome) =>
      answer(
        entryId,
        (e) => (e._tag === "browser-help" ? { ...e, status: { _tag: outcome } } : e),
        outcome === "done"
          ? "Thanks, I’m in. The inspection is booked for Thursday at 3:30."
          : "No problem. I’ll call the garage to book it instead.",
      ),
    // The sample has no browser to open.
    openBrowserHelp: nothing,
    declineSecretAsk: (entryId) =>
      answer(
        entryId,
        (e) => (e._tag === "secret-ask" ? { ...e, status: { _tag: "declined" } } : e),
        "Understood. I’ll ask the inspection office to change the booking by phone.",
      ),
    retryNotice: (entryId) =>
      update((s) =>
        updateEntry(s, entryId, (e) => (e._tag === "notice" ? { ...e, retryable: false } : e)),
      ),
    retryMessage: (entryId) =>
      inFlight(entryId, (e) =>
        e._tag === "message" ? { ...e, delivery: { _tag: "pending" } } : e,
      ),
    react: (entryId, emoji) =>
      update((s) =>
        updateEntry(s, entryId, (e) =>
          e._tag === "message" && e.reactions !== undefined
            ? { ...e, reactions: reactionsWith(e.reactions, emoji) }
            : e,
        ),
      ),
    stopBot: ({ id }) => update((s) => updateBot(s, id, setState({ _tag: "idle" }))),
    forceStopBot: ({ id }) =>
      update((s) =>
        updateBot(s, id, (bot) => ({ ...bot, state: { _tag: "idle" }, forceStop: false })),
      ),
    setBrowser: (bot, enabled) =>
      update((s) => updateBot(s, bot.id, (current) => ({ ...current, browser: enabled }))),
    stopRoom: (roomId) => stopSampleRoom(roomId),
    forceStopRoom: (roomId) => stopSampleRoom(roomId),
    setRoutineEnabled: ({ id }, enabled) =>
      update((s) => ({
        ...s,
        routines: Object.fromEntries(
          Object.entries(s.routines).map(([botId, list]) => [
            botId,
            list.map((r) =>
              r.id === id ? { ...r, enabled, nextRunAt: enabled ? r.nextRunAt : null } : r,
            ),
          ]),
        ),
      })),
    createBot: ({ name, title, primary, hidden, avatar, model, effort, fast }) => {
      // As on a server: with no model picked or to give the bot, it is refused.
      if (model === undefined && !hasDefaultModel(get().engine)) {
        return Promise.resolve({
          _tag: "failed",
          failure: { _tag: "refused", error: new Invalid({ reason: "model" }) },
        });
      }
      const botId = BotId.make(`local-bot-${++created}`);
      const key = `bot:${botId}`;
      // As on a server: the bot opens its conversation once a provider can run it.
      const canSpeak = providerGate(get().engine)._tag === "ready";
      update((s) => {
        const taken = s.roster.flatMap((row) =>
          row._tag === "bot" ? [row.bot.profile.avatar] : [],
        );
        const bot: Bot = {
          id: botId,
          profile: {
            name,
            title,
            avatar: avatar ?? freeAvatar(taken),
            job: "",
          },
          model: model ?? {
            providerId: ProviderId.make("claude-code"),
            modelId: ModelId.make("claude-sonnet-5-5"),
          },
          effort: effort ?? null,
          fast: fast ?? false,
          permissionMode: "supervised",
          primary,
          browser: true,
          onScreen: false,
          pinned: false,
          hidden: hidden ?? false,
          sectionId: null,
          state: canSpeak
            ? {
                _tag: "thinking",
                since: now(),
                stalled: false,
                typing: false,
                retrying: false,
              }
            : { _tag: "idle" },
          settingsHeld: false,
          forceStop: false,
          stopping: false,
          opening: true,
          openingStarted: canSpeak,
          suggestedReply: null,
          // A new bot sets its temperament in its opening turn.
          temperament: null,
          moment: null,
          createdAt: now(),
        };
        return {
          ...s,
          roster: [
            ...s.roster,
            { _tag: "bot", bot, lastEntry: null, lastActivityAt: null, unread: false },
          ],
        };
      });
      if (canSpeak) {
        // A first contact, as a server paces it: each message a moment after
        // the one before, the bot shown typing between them.
        const hello = [
          `Hi! I’m ${name}, and I’m here to take things off your plate.`,
          "I can sort out your files and folders, look things up and sum them up for you, or remind you of what’s coming.",
          "What should I call you?",
        ];
        const typing = setState({
          _tag: "thinking",
          since: now(),
          stalled: false,
          typing: true,
          retrying: false,
        });
        hello.forEach((text, index) => {
          const last = index === hello.length - 1;
          window.setTimeout(
            () => {
              update((s) => {
                const spoken = updateBot(
                  withEntries(s, key, (es) => appended(es, message({ _tag: "bot", botId }, text))),
                  botId,
                  last ? setState({ _tag: "idle" }) : typing,
                );
                return last
                  ? {
                      ...spoken,
                      roster: spoken.roster.map((item) =>
                        item._tag === "bot" && item.bot.id === botId
                          ? { ...item, bot: { ...item.bot, opening: false, openingStarted: false } }
                          : item,
                      ),
                    }
                  : spoken;
              });
            },
            OPENING_DELAY + index * HELLO_PAUSE,
          );
        });
      }
      return Promise.resolve({ _tag: "done", value: botId });
    },
    deleteBot: (botId) =>
      update((s) => ({
        ...s,
        roster: s.roster.filter((item) => !(item._tag === "bot" && item.bot.id === botId)),
      })),
    updateSettings: (change) => {
      update((s): State => {
        switch (change.section) {
          case "profile":
            return {
              ...s,
              settings: { ...s.settings, ...change.changes },
              settingsSaves: {
                ...s.settingsSaves,
                profile: { _tag: "saved", changes: change.changes },
              },
            };
          case "notifications":
            return {
              ...s,
              settings: {
                ...s.settings,
                notifications: { ...s.settings.notifications, ...change.changes },
              },
              settingsSaves: {
                ...s.settingsSaves,
                notifications: { _tag: "saved", changes: change.changes },
              },
            };
          case "harnesses":
            return {
              ...s,
              settings: { ...s.settings, ...change.changes },
              settingsSaves: {
                ...s.settingsSaves,
                harnesses: { _tag: "saved", changes: change.changes },
              },
            };
          case "voice":
            return {
              ...s,
              settings: {
                ...s.settings,
                voice:
                  s.settings.voice === null ? null : { ...s.settings.voice, ...change.changes },
              },
              settingsSaves: {
                ...s.settingsSaves,
                voice: { _tag: "saved", changes: change.changes },
              },
            };
          case "usage-data":
            return {
              ...s,
              settings: {
                ...s.settings,
                telemetry: {
                  enabled: change.changes.enabled,
                  heldOff: s.settings.telemetry?.heldOff ?? false,
                },
              },
              settingsSaves: {
                ...s.settingsSaves,
                "usage-data": { _tag: "saved", changes: change.changes },
              },
            };
          case "favorites":
            return {
              ...s,
              settings: { ...s.settings, ...change.changes },
              settingsSaves: {
                ...s.settingsSaves,
                favorites: { _tag: "saved", changes: change.changes },
              },
            };
          case "server-updates":
            return {
              ...s,
              settings: { ...s.settings, ...change.changes },
              settingsSaves: {
                ...s.settingsSaves,
                "server-updates": { _tag: "saved", changes: change.changes },
              },
            };
          case "leak-detection":
            return {
              ...s,
              settings: { ...s.settings, ...change.changes },
              settingsSaves: {
                ...s.settingsSaves,
                "leak-detection": { _tag: "saved", changes: change.changes },
              },
            };
        }
      });
      return Promise.resolve(true);
    },
    settingNotSaved: () => undefined,
    setSettingsOpen: (open) => update((s) => ({ ...s, settingsOpen: open })),
    showSettingsPlace: (settingsPlace) => update((s) => ({ ...s, settingsPlace })),
    startPairing: () =>
      Promise.resolve({
        _tag: "started",
        code: PairingCode.make("7KQ2M9XH4D"),
        expiresAt: DateTime.makeUnsafe(Date.now() + 5 * 60_000),
        origins: [
          ServerOrigin.make("http://192.0.2.10:3737"),
          ServerOrigin.make("http://100.64.0.7:3737"),
        ],
      }),
    revokeDevice: (deviceId) => {
      update((s) => ({ ...s, devices: s.devices.filter((device) => device.id !== deviceId) }));
      return Promise.resolve(true);
    },
    // Screens for these come later; the sample has nothing to show for them yet.
    resendMessage: nothing,
    discardMessage: nothing,
    openWorkFold: nothing,
    closeWorkFold: nothing,
    openLittleOne: nothing,
    closeLittleOne: nothing,
    openAttachment: nothing,
    openWorkImage: nothing,
    openRoutine: nothing,
    openConversation: nothing,
    openMemoryFile: nothing,
    loadOlder: nothing,
    // Every sample entry is held: a quoted one shows at once, or was deleted.
    revealEntry: (target, entryId) =>
      Promise.resolve(
        (get().entries[keyOf(target)] ?? []).some((entry) => entry.id === entryId)
          ? "shown"
          : "missing",
      ),
    loadOlderPair: nothing,
    // Every sample message is held: the one a card names is found at once.
    revealInPair: (botIds, entryId) =>
      Promise.resolve(
        messagesOf(get(), botIds).find(
          (message) => message.sentEntryId === entryId || message.receivedEntryId === entryId,
        )?.seq ?? null,
      ),
    markRead: nothing,
    markRosterRead: (target) => update((s) => withUnread(s, target, false)),
    markUnread: (target) => update((s) => withUnread(s, target, true)),
    placeBot: (botId, { primary, ...placement }) =>
      update((s) => {
        const placed: State = {
          ...s,
          roster: s.roster.map((item) => {
            if (item._tag !== "bot") return item;
            if (item.bot.id === botId)
              return {
                ...item,
                bot: { ...item.bot, ...placement, ...(primary ? { primary } : {}) },
              };
            // One primary bot at a time: making another one primary replaces it.
            return primary && item.bot.primary
              ? { ...item, bot: { ...item.bot, primary: false } }
              : item;
          }),
        };
        return placement.pinned === undefined
          ? placed
          : withPin(placed, { _tag: "bot", botId }, placement.pinned);
      }),
    placeRoom: (roomId, placement) =>
      update((s) => {
        const placed = updateRoom(s, roomId, (room) => ({ ...room, ...placement }));
        return placement.pinned === undefined
          ? placed
          : withPin(placed, { _tag: "room", roomId }, placement.pinned);
      }),
    createSection: (name, botId) => {
      const id = SectionId.make(`local-section-${++created}`);
      update((s) => {
        const made = { ...s, sections: [...s.sections, { id, name }] };
        return botId === null ? made : updateBot(made, botId, (bot) => ({ ...bot, sectionId: id }));
      });
      return { id, made: Promise.resolve(id) };
    },
    updateSection: (sectionId, { name, before }) =>
      update((s) => {
        const renamed = s.sections.map((section) =>
          section.id === sectionId && name !== undefined ? { ...section, name } : section,
        );
        return {
          ...s,
          sections: before === undefined ? renamed : placedSection(renamed, sectionId, before),
        };
      }),
    // Its bots stay, in no section.
    deleteSection: (sectionId) =>
      update((s) => ({
        ...s,
        sections: s.sections.filter((section) => section.id !== sectionId),
        roster: s.roster.map((item) =>
          item._tag === "bot" && item.bot.sectionId === sectionId
            ? { ...item, bot: { ...item.bot, sectionId: null } }
            : item,
        ),
      })),
    setShown: nothing,
    newBot: nothing,
    newBotFromTemplate: nothing,
    shareBotTemplate: nothing,
    // The room form belongs to the client runtime's source; the sample has no dialog for it.
    newRoom: nothing,
    startRoomWith: nothing,
    // As a draft is sent: the message lands in the bot's conversation, which answers it.
    sendQuickMessage: ({ target, text }) => {
      const sent = message({ _tag: "operator" }, text);
      const key = keyOf(target);
      update((s) => withEntries(s, key, (es) => appended(es, sent)));
      if (target._tag === "conversation") {
        replyLater(
          target.botId,
          key,
          "Noted. This is the sample team, so nothing really runs, but the message is here.",
        );
      }
      return Promise.resolve({ _tag: "done", value: sent.id });
    },
    setCardBot: nothing,
    editRoom: nothing,
    archiveRoom: (roomId) => {
      update((s) =>
        updateRoom(s, roomId, (room) =>
          room.status === "archived" ? room : { ...room, status: "archived", archivedAt: now() },
        ),
      );
      return Promise.resolve();
    },
    unarchiveRoom: (roomId) => {
      update((s) =>
        updateRoom(s, roomId, (room) =>
          room.status === "active" || room.members.length < ROOM_MEMBERS.min
            ? room
            : {
                id: room.id,
                name: room.name,
                pinned: room.pinned,
                hidden: room.hidden,
                createdAt: room.createdAt,
                status: "active",
                members: room.members,
                work: "none",
                forceStop: false,
                answering: [],
                memberWork: [],
              },
        ),
      );
      return Promise.resolve();
    },
    deleteRoom: (roomId) =>
      update((s) => ({
        ...s,
        roster: s.roster.filter((item) => !(item._tag === "room" && item.room.id === roomId)),
      })),
    editProfile: nothing,
    freshStart: nothing,
    refreshSettings: nothing,
    signOutSite: () => Promise.resolve(true),
    signOutBrowser: () => Promise.resolve(true),
    usageData: { sent: () => Promise.resolve(sampleSentEvents), record: () => {} },
    carriedLicenses: () => Promise.resolve(sampleLicenses),
    providerActions: sampleProviderActions,
    whatsNew: {
      view: whatsNewViews.opened,
      open: () => {},
      openedItself: () => {},
      setOpenAfterUpdate: () => {},
    },
    secrets: sampleSecretsIntents(secrets),
    telegram: sampleTelegramIntents(
      () => get().telegram,
      (change) => update((s) => ({ ...s, telegram: change(s.telegram) })),
    ),
    voice: sampleVoice,
    themes: sampleThemesIntents({
      get: () => get().themes,
      set: (themes) => update((s) => ({ ...s, themes })),
    }),
    refreshDevices: nothing,
    loadMoreTurns: nothing,
    retryTurns: nothing,
    signOut: () => Promise.resolve(true),
  };
}

/** The sample messages between the two bots of `botIds`, oldest first. */
const messagesOf = (state: State, botIds: PairBotIds): ReadonlyArray<TeammateMessage> =>
  state.pairMessages.find((messages) => {
    const first = messages[0];
    return first !== undefined && inPair(botIds, first.from) && inPair(botIds, first.to);
  }) ?? [];

/** Text as the sample's search compares it: case and accents set aside. */
const foldText = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/**
 * The sample's messages that hold every word searched at the start of one of
 * theirs, newest first, as a server finds them (decision 0153): a page of
 * `MESSAGE_SEARCH_PAGE` after `offset`, each message's words found marked.
 */
const sampleSearch =
  (current: () => State): SearchMessages =>
  (query, offset) => {
    const words = foldText(query)
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word !== "");
    const state = current();
    const places = state.roster.flatMap((item): ReadonlyArray<EntryTarget> =>
      item._tag === "bot"
        ? [
            { _tag: "conversation", botId: item.bot.id },
            { _tag: "telegram", botId: item.bot.id },
          ]
        : [{ _tag: "room", roomId: item.room.id }],
    );
    const found = (token: string) => words.some((word) => foldText(token).startsWith(word));
    const hits = places
      .flatMap((target) =>
        (state.entries[keyOf(target)] ?? []).flatMap((entry): ReadonlyArray<MessageSearchHit> => {
          if (entry._tag !== "message" || entry.author._tag === "system" || words.length === 0)
            return [];
          const tokens = entry.text.split(/([\p{L}\p{N}][\p{L}\p{M}\p{N}]*)/u);
          const all = words.every((word) =>
            tokens.some((token) => foldText(token).startsWith(word)),
          );
          if (!all) return [];
          return [
            {
              target,
              entryId: entry.id,
              order: entry.order,
              author: entry.author,
              saidAt: entry.createdAt,
              snippet: tokens
                .filter((token) => token !== "")
                .map((token) => ({ text: token, match: found(token) })),
            },
          ];
        }),
      )
      .toSorted((a, b) => DateTime.toEpochMillis(b.saidAt) - DateTime.toEpochMillis(a.saidAt));
    return Promise.resolve({
      _tag: "done",
      value: {
        hits: hits.slice(offset, offset + MESSAGE_SEARCH_PAGE),
        more: hits.length > offset + MESSAGE_SEARCH_PAGE,
      },
    });
  };

function toData(state: State, secrets: SecretsView, searchMessages: SearchMessages): ShellData {
  return {
    searchMessages,
    freeAnswers: true,
    engine: state.engine,
    engineStale: false,
    signIns: new Map(),
    roster: state.roster,
    noneYet: state.roster.length === 0,
    sections: state.sections,
    pins: state.pins,
    apps: state.apps,
    conversationMentions: true,
    quotes: true,
    quoteComments: true,
    suggestReplies: state.settings.suggestReplies === true,
    conversation: (target) => ({
      phase: "ready",
      answered: true,
      stale: false,
      items: state.entries[keyOf(target)] ?? [],
      hasOlder: false,
      loadingOlder: false,
    }),
    pairs: state.pairs,
    pair: (botIds) => ({
      phase: "ready",
      messages: messagesOf(state, botIds),
      hasOlder: false,
      loadingOlder: false,
    }),
    draft: (target) => state.drafts[keyOf(target)] ?? blankDraft,
    // The sample is one tab: nothing else replaces its drafts, or pairs anew.
    offer: () => null,
    draftsLoading: false,
    draftsFailed: false,
    draftNotSaved: () => false,
    replyAside: (target) => state.repliesAside[keyOf(target)] ?? null,
    submitting: (entryId) => state.inFlight.has(entryId),
    workSteps: (entryId) => state.workSteps[entryId] ?? null,
    littleOne: (id) => state.littleOneHistories[id] ?? null,
    routines: (botId) => state.routines[botId] ?? [],
    files: (botId) => state.files[botId] ?? [],
    memory: (botId) => state.memory[botId] ?? [],
    connectors: state.connectors,
    connectorsStale: false,
    skills: state.skills,
    settings: state.settings,
    themes: { supported: true, library: state.themes, known: true, look: sampleLook(state.themes) },
    settingsSaves: state.settingsSaves,
    settingsOpen: state.settingsOpen,
    settingsPlace: state.settingsPlace,
    devices: state.devices,
    recentTurns: {
      read: { _tag: "ready", value: state.recentTurns, stale: false },
      loadingMore: false,
      failed: false,
    },
    browserSignIns: {
      _tag: "ready",
      value: {
        status: "ready",
        sites: [{ site: "docevida.example" }, { site: "correiodobairro.example", tooBig: true }],
      },
      stale: false,
    },
    connected: true,
    rosterStale: false,
    signInUnencrypted: false,
    serverVersion: "0.21.0",
    secrets,
    telegram: { supported: true, status: state.telegram },
    personLogins: true,
    passwordCheckup: true,
    addresses: true,
    cards: true,
  };
}

/** A bot's card over the sample team, outside the shell: it sends, and opens nothing. */
export const sampleCardIntents = (source: ShellSource): BotCardIntents => ({
  talk: () => {},
  startRoom: () => {},
  openRoutines: () => {},
  openDetails: () => {},
  send: source.intents.sendQuickMessage,
  routines: source.data.routines,
  showing: () => {},
});

/**
 * The sample team, with intents that change it. Each call keeps its own copy.
 * `firstRun` starts it with no bots, at the first-run screen; `engine`, when
 * given, replaces the team's engine.
 */
export function useSampleSource({
  firstRun = false,
  engine,
  sharedBrowser = false,
  pausedTab,
}: {
  firstRun?: boolean;
  engine?: EngineStatus;
  /** The server shares its tabs, as a server from 0.16 on does. */
  sharedBrowser?: boolean;
  /** How Scout's tabs stand, open in no browser: as `sampleBrowser` takes it. */
  pausedTab?: Extract<BrowserTabWhere, { readonly kind: "parked" }> | undefined;
} = {}): ShellSource & {
  /** The dialogs the source holds over the shell: the connectors screen. */
  readonly overlays: ReactNode;
} {
  const [store] = useState(() => {
    const base = sampleTeam(SAMPLE_NOW);
    const team: State = {
      ...base,
      inFlight: new Set(),
      drafts: {},
      repliesAside: {},
      settingsSaves: {
        profile: { _tag: "idle" },
        notifications: { _tag: "idle" },
        harnesses: { _tag: "idle" },
        voice: { _tag: "idle" },
        "usage-data": { _tag: "idle" },
        favorites: { _tag: "idle" },
        "server-updates": { _tag: "idle" },
        "leak-detection": { _tag: "idle" },
      },
      settingsOpen: false,
      settingsPlace: null,
      connectors: sampleConnectors,
      skills: sampleSkills,
      connectorsOpening: null,
      themes: sampleThemeLibrary,
      apps: sampleBotApps,
      pins: firstPins(base.roster, sampleBotApps),
    };
    const started = firstRun ? withoutBots(team) : team;
    return createStore(engine === undefined ? started : { ...started, engine });
  });
  // A secret saved from a bot's ask closes its card as the server would.
  const [secrets] = useState(() =>
    sampleSecrets({
      state: "ready",
      secrets: firstRun ? [] : galleryVariants(SAMPLE_NOW).savedSecrets,
      now,
      onSaved: (request) =>
        store.update((s) =>
          updateEntry(s, request, (e) =>
            e._tag === "secret-ask" ? { ...e, status: { _tag: "saved" } } : e,
          ),
        ),
    }),
  );
  const [searchMessages] = useState(() => sampleSearch(store.get));
  const state = useSyncExternalStore(store.subscribe, store.get);
  const secretsView = useSyncExternalStore(secrets.view.subscribe, secrets.view.get);
  const connectorsIntents = useMemo(
    () => ({
      ...sampleConnectorsIntents({
        get: () => store.get().connectors,
        change: (upsert, remove) =>
          store.update((s) => ({
            ...s,
            connectors: applyConnectorChange(s.connectors, upsert, remove),
          })),
      }),
      // As the live source: Settings opens over the connectors, which wait as they were.
      openSecrets: () =>
        store.update((s) => ({
          ...s,
          settingsOpen: true,
          settingsPlace: { page: "secrets", sub: null },
        })),
    }),
    [store],
  );
  const skillsIntents = useMemo(
    () =>
      sampleSkillsIntents({
        get: () => store.get().skills,
        set: (skills) => store.update((s) => ({ ...s, skills })),
      }),
    [store],
  );
  const intents: ShellIntents = useMemo(
    () => ({
      ...sampleIntents(store, secrets),
      connectorActions: connectorsIntents,
      skillActions: skillsIntents,
    }),
    [store, secrets, connectorsIntents, skillsIntents],
  );
  // Scout shops in its browser.
  const [browser] = useState(() =>
    sampleBrowser([ids.scout], { shared: sharedBrowser, paused: pausedTab }),
  );
  return {
    data: toData(state, secretsView, searchMessages),
    intents,
    browser,
    overlays: (
      <ConnectorsDialog
        opening={state.connectorsOpening}
        aside={state.settingsOpen}
        connectors={state.connectors}
        stale={false}
        bots={botsOf(state)}
        skills={state.skills}
        connected
        intents={connectorsIntents}
        skillsIntents={skillsIntents}
        onClose={() => store.update((s) => ({ ...s, connectorsOpening: null }))}
      />
    ),
  };
}

/**
 * Development's stand-in for the server: the sample team, and a clock held at
 * the sample's moment so its times read as they were written.
 */
export function SampleSourceProvider({ children }: { children: ReactNode }) {
  const { overlays, ...source } = useSampleSource();
  const { locale } = useI18n();
  // An image or a document the operator attached here shows as it would from a server.
  const [viewing, setViewing] = useState<ImageSource | null>(null);
  const [reading, setReading] = useState<Attachment | null>(null);
  const intents: ShellIntents = {
    ...source.intents,
    openAttachment: (attachment) => {
      if (showsImage(attachment) && attached.has(attachment.id)) {
        setViewing({ _tag: "file", attachment });
      } else if (documentKind(attachment) !== null) {
        setReading(attachment);
      }
    },
    openWorkImage: (id) => setViewing({ _tag: "work", id }),
  };
  // A file the operator attached here, else one of the sample's own.
  const documentBytes = (attachment: Attachment) => {
    const blob = attached.get(attachment.id);
    return blob === undefined
      ? sampleDocumentBytes(attachment)
      : blob.arrayBuffer().then((buffer) => new Uint8Array(buffer));
  };
  return (
    <ClockProvider now={SAMPLE_NOW}>
      <ShellSourceProvider source={{ ...source, intents }}>
        <AttachmentImagesProvider
          fetch={(image) => {
            if (image._tag === "work") return galleryImage(image);
            const blob = attached.get(image.attachment.id);
            return Promise.resolve(blob === undefined ? null : { blob, photoEdge: null });
          }}
        >
          <DocumentsProvider key={locale} fetch={documentBytes} locale={locale}>
            {children}
            {overlays}
            <ImageViewer image={viewing} onClose={() => setViewing(null)} onSave={() => {}} />
            <DocumentViewer
              attachment={reading}
              onClose={() => setReading(null)}
              onSave={() => {}}
            />
          </DocumentsProvider>
        </AttachmentImagesProvider>
      </ShellSourceProvider>
    </ClockProvider>
  );
}
