// SPDX-License-Identifier: AGPL-3.0-or-later
import type {
  Bot,
  BotAppId,
  BotAppSummary,
  BotId,
  EngineStatus,
  Room,
  RoomId,
  RosterItem,
} from "@j3-bots/contracts";
import { aiNameOf } from "@j3-bots/client-runtime/presentation";
import { createContext, use, useMemo, useState, type ReactNode } from "react";
import type { I18n } from "@j3-bots/i18n";
import type { PresentationContext } from "@j3-bots/client-runtime/wording";
import { useClock } from "./clock";

const I18nContext = createContext<I18n | null>(null);

/**
 * The sentences of a language already in hand: what `I18nProvider`
 * (./messages) gives its tree once they have loaded, or a test's at once.
 */
export function I18nValue({ i18n, children }: { i18n: I18n; children: ReactNode }) {
  return <I18nContext value={i18n}>{children}</I18nContext>;
}

export const useI18n = (): I18n => {
  const i18n = use(I18nContext);
  if (i18n === null) throw new Error("The interface's text is read outside an I18nValue.");
  return i18n;
};

const BotsContext = createContext<ReadonlyMap<BotId, Bot>>(new Map());
const RoomsContext = createContext<ReadonlyMap<RoomId, Room>>(new Map());
const ProfilesContext = createContext<ReadonlyMap<BotId, BotProfileOf>>(new Map());
const RoomNamesContext = createContext<ReadonlyMap<RoomId, string>>(new Map());
const EngineContext = createContext<EngineStatus | null>(null);
const AppsContext = createContext<ReadonlyMap<BotAppId, BotAppSummary> | null>(null);

/**
 * Every bot and room the operator has, so any entry can show who said or was
 * asked something, and a notice can name a room as it is called now; the
 * engine's status, so a line can name the AI a bot thinks with; and the bot
 * apps, null where the server keeps none or they have not loaded, so a line
 * names an app as it is called now.
 */
export function RosterProvider({
  roster,
  engine,
  apps = null,
  children,
}: {
  roster: ReadonlyArray<RosterItem>;
  engine: EngineStatus | null;
  apps?: ReadonlyArray<BotAppSummary> | null;
  children: ReactNode;
}) {
  const bots = useMemo(
    () =>
      new Map(
        roster.flatMap((item) => (item._tag === "bot" ? [[item.bot.id, item.bot] as const] : [])),
      ),
    [roster],
  );
  const rooms = useMemo(
    () =>
      new Map(
        roster.flatMap((item) =>
          item._tag === "room" ? [[item.room.id, item.room] as const] : [],
        ),
      ),
    [roster],
  );
  const library = useMemo(
    () => (apps === null ? null : new Map(apps.map((app) => [app.id, app] as const))),
    [apps],
  );
  // The roster changes with every entry of every conversation, and a bot with each step of its
  // work; what names and draws one changes far less. Kept apart, what only names or draws a bot,
  // as every message does, does not draw again with each.
  const profiles = useSettled(
    useMemo(
      () =>
        new Map<BotId, BotProfileOf>(
          [...bots.values()].map((bot) => [bot.id, { id: bot.id, profile: bot.profile }] as const),
        ),
      [bots],
    ),
    sameProfiles,
  );
  const roomNames = useSettled(
    useMemo(
      () =>
        new Map<RoomId, string>([...rooms.values()].map((room) => [room.id, room.name] as const)),
      [rooms],
    ),
    sameNames,
  );
  return (
    <BotsContext value={bots}>
      <RoomsContext value={rooms}>
        <ProfilesContext value={profiles}>
          <RoomNamesContext value={roomNames}>
            <EngineContext value={engine}>
              <AppsContext value={library}>{children}</AppsContext>
            </EngineContext>
          </RoomNamesContext>
        </ProfilesContext>
      </RoomsContext>
    </BotsContext>
  );
}

/**
 * `value`, or the one this gave before while `same` finds the two alike, so
 * what reads it draws again only when what it reads changed.
 */
function useSettled<T>(value: T, same: (kept: T, next: T) => boolean): T {
  const [kept, setKept] = useState(value);
  if (kept === value || same(kept, value)) return kept;
  setKept(value);
  return value;
}

const sameProfiles = (
  kept: ReadonlyMap<BotId, BotProfileOf>,
  next: ReadonlyMap<BotId, BotProfileOf>,
): boolean => {
  if (kept.size !== next.size) return false;
  for (const [id, { profile }] of next) {
    const before = kept.get(id)?.profile;
    if (
      before === undefined ||
      before.name !== profile.name ||
      before.title !== profile.title ||
      before.avatar.shape !== profile.avatar.shape ||
      before.avatar.color !== profile.avatar.color
    )
      return false;
  }
  return true;
};

const sameNames = <K,>(kept: ReadonlyMap<K, string>, next: ReadonlyMap<K, string>): boolean =>
  kept.size === next.size && [...next].every(([id, name]) => kept.get(id) === name);

export const useBot = (id: BotId): Bot | null => use(BotsContext).get(id) ?? null;
export const useBots = (): ReadonlyMap<BotId, Bot> => use(BotsContext);

/** What a face or a name of a bot shows of it, as an app's parts draw them. */
export interface BotFace {
  readonly id: BotId;
  readonly profile: Pick<Bot["profile"], "name" | "avatar">;
}

/** What names and draws a bot beside what it said: its face, its name and its title. */
export interface BotProfileOf {
  readonly id: BotId;
  readonly profile: Pick<Bot["profile"], "name" | "title" | "avatar">;
}

/**
 * The roster's bots as their messages name and draw them. It changes only
 * when one of them is renamed, retitled or drawn anew, or comes or goes, not
 * with what a bot does.
 */
export const useBotProfiles = (): ReadonlyMap<BotId, BotProfileOf> => use(ProfilesContext);

const FacesContext = createContext<ReadonlyMap<BotId, BotFace> | null>(null);

/**
 * The bots a page names and draws when it has no roster, as a Mini App's
 * has only its bot (decision 0136). Below it, `useBotFaces` reads these in
 * place of the roster's.
 */
export function BotFaces({
  faces,
  children,
}: {
  readonly faces: ReadonlyArray<BotFace>;
  readonly children: ReactNode;
}) {
  const byId = useMemo(() => new Map(faces.map((face) => [face.id, face] as const)), [faces]);
  return <FacesContext value={byId}>{children}</FacesContext>;
}

/** The bots a face or a name can be drawn for: the roster's, or the ones `BotFaces` gives. */
export const useBotFaces = (): ReadonlyMap<BotId, BotFace> =>
  use(FacesContext) ?? use(ProfilesContext);
export const useRooms = (): ReadonlyMap<RoomId, Room> => use(RoomsContext);
/** The bot apps, null where the server keeps none or they have not loaded. */
export const useApps = (): ReadonlyMap<BotAppId, BotAppSummary> | null => use(AppsContext);

export function usePresentation(): PresentationContext {
  const i18n = useI18n();
  const { now, timeZone } = useClock();
  // The names alone, so it changes only when what it says does.
  const profiles = use(ProfilesContext);
  const roomNames = use(RoomNamesContext);
  const engine = use(EngineContext);
  const apps = use(AppsContext);
  return useMemo(
    () => ({
      i18n,
      now,
      timeZone,
      botName: (id: BotId) => profiles.get(id)?.profile.name ?? null,
      roomName: (id: RoomId) => roomNames.get(id) ?? null,
      aiName: (bot: Bot) => aiNameOf(engine, bot.model.providerId),
      appName: (id: BotAppId) => apps?.get(id)?.name ?? null,
    }),
    [i18n, now, timeZone, profiles, roomNames, engine, apps],
  );
}
