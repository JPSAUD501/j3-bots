// SPDX-License-Identifier: AGPL-3.0-or-later
import { aiNameOf, knownTimeZone } from "@j3-bots/client-runtime/presentation";
import {
  useEngineStatus,
  useJ3Client,
  useReadable,
  useSettings,
} from "@j3-bots/client-runtime/react";
import {
  type BotProfileOf,
  sameNames,
  useSettled,
  useSettledProfiles,
} from "@j3-bots/client-runtime/react/settled";
import type { PresentationContext } from "@j3-bots/client-runtime/wording";
import type { J3Client, Synced } from "@j3-bots/client-runtime";
import type {
  Bot,
  BotAppId,
  BotAppLibrary,
  BotAppSummary,
  BotId,
  EngineStatus,
  Room,
  RoomId,
  RosterItem,
} from "@j3-bots/contracts";
import type { I18n } from "@j3-bots/i18n";
import * as DateTime from "effect/DateTime";
import { createContext, type ReactNode, use, useEffect, useMemo, useState } from "react";
import { useI18n } from "./i18n.ts";
import { phoneTimeZone } from "./platform/timeZone.ts";

const deviceTimeZone = () => phoneTimeZone() ?? "UTC";

/** The current time for relative labels, updated every half minute. */
function useNow(): DateTime.Utc {
  const [now, setNow] = useState(() => DateTime.makeUnsafe(Date.now()));
  useEffect(() => {
    const timer = setInterval(() => setNow(DateTime.makeUnsafe(Date.now())), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

const PresentationContextValue = createContext<PresentationContext | null>(null);
const BotsContext = createContext<ReadonlyMap<BotId, Bot>>(new Map());
const ProfilesContext = createContext<ReadonlyMap<BotId, BotProfileOf>>(new Map());
const RoomsContext = createContext<ReadonlyMap<RoomId, Room>>(new Map());
const AppsContext = createContext<ReadonlyMap<BotAppId, BotAppSummary> | null>(null);

/** The time zone the operator saved, when the device knows it; else the device's own. */
const timeZoneOf = (saved: string | null): string =>
  (saved === null ? null : knownTimeZone(saved)) ?? deviceTimeZone();

/** Every bot by id, those behind the scenes too: an old message names its speaker however the roster shows it now. */
const botsOf = (roster: ReadonlyArray<RosterItem>): ReadonlyMap<BotId, Bot> =>
  new Map(
    roster.flatMap((item) => (item._tag === "bot" ? [[item.bot.id, item.bot] as const] : [])),
  );

/**
 * Every bot app by id, archived ones too, once the library loads from a
 * server that keeps them; null otherwise.
 */
const appsOf = (
  supported: boolean,
  library: Synced<BotAppLibrary>,
): ReadonlyMap<BotAppId, BotAppSummary> | null =>
  supported && library._tag === "ready"
    ? new Map(library.value.apps.map((app) => [app.id, app] as const))
    : null;

/**
 * Every room by id, archived ones and those behind the scenes too, so a notice or a mention
 * names the room as it is called now.
 */
const roomsOf = (roster: ReadonlyArray<RosterItem>): ReadonlyMap<RoomId, Room> =>
  new Map(
    roster.flatMap((item) => (item._tag === "room" ? [[item.room.id, item.room] as const] : [])),
  );

/** Every bot's name by id. */
const botNamesOf = (bots: ReadonlyMap<BotId, Bot>): ReadonlyMap<BotId, string> =>
  new Map([...bots.values()].map((bot) => [bot.id, bot.profile.name] as const));

/** Every room's name by id. */
const roomNamesOf = (rooms: ReadonlyMap<RoomId, Room>): ReadonlyMap<RoomId, string> =>
  new Map([...rooms.values()].map((room) => [room.id, room.name] as const));

const contextOf = (input: {
  readonly i18n: I18n;
  readonly now: DateTime.Utc;
  readonly timeZone: string;
  readonly botNames: ReadonlyMap<BotId, string>;
  readonly roomNames: ReadonlyMap<RoomId, string>;
  readonly engine: EngineStatus | null;
  readonly apps: ReadonlyMap<BotAppId, BotAppSummary> | null;
}): PresentationContext => ({
  i18n: input.i18n,
  now: input.now,
  timeZone: input.timeZone,
  botName: (id: BotId) => input.botNames.get(id) ?? null,
  roomName: (id: RoomId) => input.roomNames.get(id) ?? null,
  aiName: (bot: Bot) => aiNameOf(input.engine, bot.model.providerId),
  appName: (id: BotAppId) => input.apps?.get(id)?.name ?? null,
});

/**
 * What every sentence needs, read from `client` as it is now, for what is
 * worded outside the screens: what a home-screen widget says.
 */
export const presentationNow = (client: J3Client, i18n: I18n): PresentationContext => {
  const roster = client.roster.get();
  const items = roster._tag === "ready" ? roster.value : [];
  const settings = client.settings.get();
  const engine = client.engine.get();
  return contextOf({
    i18n,
    now: DateTime.makeUnsafe(Date.now()),
    timeZone: timeZoneOf(settings._tag === "ready" ? settings.value.timeZone : null),
    botNames: botNamesOf(botsOf(items)),
    roomNames: roomNamesOf(roomsOf(items)),
    engine: engine._tag === "ready" ? engine.value : null,
    apps: appsOf(client.apps.supported.get(), client.apps.library.get()),
  });
};

/**
 * What every sentence and time on screen needs: the language, the time now,
 * the operator's time zone as saved in Settings (the device's until the
 * settings are read, or when the device does not know that zone), and every
 * bot, room and bot app by id.
 */
export function PresentationProvider({ children }: { readonly children: ReactNode }) {
  const i18n = useI18n();
  const now = useNow();
  const settings = useSettings();
  const client = useJ3Client();
  const roster = useReadable(client.roster);
  const library = useReadable(client.apps.library);
  const appsSupported = useReadable(client.apps.supported);
  const engineStatus = useEngineStatus();
  const engine = engineStatus._tag === "ready" ? engineStatus.value : null;
  const saved = settings._tag === "ready" ? settings.value.timeZone : null;
  const timeZone = useMemo(() => timeZoneOf(saved), [saved]);
  const bots = useMemo(() => botsOf(roster._tag === "ready" ? roster.value : []), [roster]);
  const rooms = useMemo(() => roomsOf(roster._tag === "ready" ? roster.value : []), [roster]);
  const apps = useMemo(() => appsOf(appsSupported, library), [appsSupported, library]);
  // The roster changes with every entry of every conversation, and a bot with each step of its
  // work; the names a sentence uses change far less. Kept apart, what only words a sentence, as
  // every row of a conversation does, does not draw again with each.
  const botNames = useSettled(
    useMemo(() => botNamesOf(bots), [bots]),
    sameNames,
  );
  const profiles = useSettledProfiles(bots);
  const roomNames = useSettled(
    useMemo(() => roomNamesOf(rooms), [rooms]),
    sameNames,
  );
  const context = useMemo(
    () => contextOf({ i18n, now, timeZone, botNames, roomNames, engine, apps }),
    [i18n, now, timeZone, botNames, roomNames, engine, apps],
  );
  return (
    <PresentationContextValue value={context}>
      <BotsContext value={bots}>
        <ProfilesContext value={profiles}>
          <RoomsContext value={rooms}>
            <AppsContext value={apps}>{children}</AppsContext>
          </RoomsContext>
        </ProfilesContext>
      </BotsContext>
    </PresentationContextValue>
  );
}

export const usePresentation = (): PresentationContext => {
  const context = use(PresentationContextValue);
  if (context === null) throw new Error("usePresentation needs a PresentationProvider above it.");
  return context;
};

/** Every bot the operator has, by id, those behind the scenes included. */
export const useBots = (): ReadonlyMap<BotId, Bot> => use(BotsContext);

/**
 * Every bot as its messages name and draw it. It changes only when one of
 * them is renamed, retitled or drawn anew, or comes or goes, not with what a
 * bot does: for a row that shows no more of a bot, which so draws no more often.
 */
export const useBotProfiles = (): ReadonlyMap<BotId, BotProfileOf> => use(ProfilesContext);

/** Every room the operator has, by id, archived ones and those behind the scenes included. */
export const useRooms = (): ReadonlyMap<RoomId, Room> => use(RoomsContext);

/** Every bot the operator has, those behind the scenes included, in the roster's order. */
export const useBotList = (): ReadonlyArray<Bot> => {
  const bots = useBots();
  return useMemo(() => [...bots.values()], [bots]);
};

/**
 * Every bot app by id, archived ones too; null from a server that keeps none,
 * and until the library loads.
 */
export const useApps = (): ReadonlyMap<BotAppId, BotAppSummary> | null => use(AppsContext);
