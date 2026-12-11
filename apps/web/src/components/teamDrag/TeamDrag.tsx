// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type Bot,
  type BotId,
  type PinKey,
  type RoomId,
  ROOM_UNDO_SECONDS,
  type RosterItem,
  type RosterItemKey,
} from "@j3-bots/contracts";
import {
  type DropOutcome,
  dropOutcome,
  rosterKeyOf,
  rosterKeyText,
} from "@j3-bots/client-runtime/presentation";
import type { TeamAnswer, TeamIntents, UndoOffer } from "@j3-bots/client-runtime/teamDrag";
import type { FormationPhase } from "@j3-bots/client-runtime/presentation";
import { createContext, type ReactNode, use, useEffect, useRef, useState } from "react";
import { useI18n } from "../../app/context";
import { deferred, preloadWhenIdle } from "../../lib/deferred";
import type { AvatarEntrance } from "../avatar/BotAvatar";
import { RoomAvatar, type RoomAvatarMember } from "../avatar/RoomAvatar";
import { SwapText } from "../SwapText";
import { FaceRegistry } from "./faces";

/** The Pinned strip's own order, which a bot's tile dropped between two others changes. */
export interface StripOrder {
  readonly move: (key: PinKey, to: number) => void;
}

/** What the roster's rows, tiles and faces share with the drag. */
interface TeamDragValue {
  readonly faces: FaceRegistry;
  /** Null where bots cannot be put together: a server that does not, or no roster shown. */
  readonly teams: Teams | null;
}

interface Teams {
  /** The roster's bots and rooms, which a bot can be put with. */
  readonly items: ReadonlyArray<RosterItem>;
  /** What putting `held` on `target` does. */
  readonly outcome: (held: BotId, target: RosterItemKey) => DropOutcome;
  /** Puts `held` on `target`, as a drop does: from the menu's Form a room with. */
  readonly put: (held: BotId, target: RosterItemKey) => void;
  /** The strip shown now, whose tiles a held bot's tile can move between. */
  readonly setStrip: (strip: StripOrder | null) => void;
}

const fallback: TeamDragValue = { faces: new FaceRegistry(), teams: null };
const TeamDragContext = createContext<TeamDragValue>(fallback);

export const useTeamDrag = (): TeamDragValue => use(TeamDragContext);

// What only a drag or a put needs comes after the roster shows: the drag itself, with the
// lifted bot and its styles, the bar that offers Undo, and what both say.
const DragEngine = deferred(() => import("./DragEngine").then((module) => module.DragEngine));
const TeamUndo = deferred(
  () => import("./TeamUndo").then((module) => module.TeamUndo),
  (props) => props.offer !== null,
);
const wording = () => import("./TeamUndo");

/** The row menu's Form a room with, whose code comes with the rest of the drag's. */
export const FormRoomRows = deferred(() =>
  import("./FormRoomRows").then((module) => module.FormRoomRows),
);

/**
 * A formed room's picture while its team builds and as it becomes ready,
 * with its code: the room's plain picture until then.
 */
export const FormationPicture = deferred(
  () => import("./FormationPicture").then((module) => module.FormationPicture),
  undefined,
  ({
    members,
    size,
    entrance,
  }: {
    readonly members: ReadonlyArray<RoomAvatarMember>;
    readonly phase: FormationPhase;
    readonly size: number;
    readonly entrance?: false | AvatarEntrance;
  }) => <RoomAvatar members={members} size={size} entrance={entrance ?? false} />,
);

/** What a formed room's row says, changing with a blur, with its code: plain words until then. */
export const BlurSwap = deferred(
  () => import("./BlurSwap").then((module) => module.BlurSwap),
  undefined,
  ({
    text,
    className,
  }: {
    readonly text: string;
    readonly className?: string;
    readonly follows?: boolean;
  }) => <SwapText text={text} {...(className === undefined ? {} : { className })} />,
);

/**
 * Lets the operator put bots together in the roster (decision 0188): a bot
 * picked up and dropped on another forms a room of the two, on a room joins
 * it (`DragEngine`), and the row menu's Form a room with does the same. A
 * put leaves Undo for a few seconds, before the bots are woken. Every step
 * is announced. Rows, tiles and rail faces inside `data-team-drag` can be
 * picked up.
 */
export function TeamDrag({
  items,
  intents,
  children,
}: {
  readonly items: ReadonlyArray<RosterItem>;
  /** Null from a server that does not form rooms with a gesture. */
  readonly intents: TeamIntents | null;
  readonly children: ReactNode;
}) {
  const i18n = useI18n();
  const [faces] = useState(() => new FaceRegistry());
  const [offer, setOffer] = useState<UndoOffer | null>(null);
  const [said, setSaid] = useState("");
  const strip = useRef<StripOrder | null>(null);
  const forms = intents !== null;

  useEffect(() => {
    if (forms) {
      preloadWhenIdle(
        TeamUndo.preload,
        FormRoomRows.preload,
        FormationPicture.preload,
        BlurSwap.preload,
        wording,
      );
    }
  }, [forms]);

  const byKey = new Map(items.map((item) => [rosterKeyText(rosterKeyOf(item)), item]));
  const roomOf = (roomId: RoomId) => {
    const item = byKey.get(rosterKeyText({ _tag: "room", roomId }));
    return item?._tag === "room" ? item.room : undefined;
  };
  const nameOf = (key: RosterItemKey) => {
    const item = byKey.get(rosterKeyText(key));
    if (item === undefined) return i18n.t("bot.unknown");
    return item._tag === "bot" ? item.bot.profile.name : item.room.name;
  };

  const answered = (answer: TeamAnswer) => {
    setOffer(answer.offer);
    setSaid(answer.said);
  };

  const put = (held: Bot, outcome: DropOutcome) => {
    if (intents === null) return;
    void wording()
      .then(({ putTogether }) => putTogether(intents, held, outcome, { i18n, nameOf }))
      .then((answer) => {
        if (answer !== null) answered(answer);
      });
  };

  const undo = (offered: Exclude<UndoOffer, { readonly _tag: "failed" }>) => {
    if (intents === null) return;
    setOffer(null);
    void wording()
      .then(({ takeBack }) => takeBack(intents, offered, i18n))
      .then(answered);
  };

  const value: TeamDragValue = {
    faces,
    teams:
      intents === null
        ? null
        : {
            items,
            outcome: (held, target) => dropOutcome(held, target, roomOf),
            put: (held, target) => {
              const item = byKey.get(rosterKeyText({ _tag: "bot", botId: held }));
              if (item?._tag !== "bot") return;
              put(item.bot, dropOutcome(held, target, roomOf));
            },
            setStrip: (next) => {
              strip.current = next;
            },
          },
  };

  return (
    <TeamDragContext value={value}>
      {children}
      {forms && (
        <DragEngine.Component
          items={items}
          faces={faces}
          strip={strip}
          onDrop={put}
          announce={setSaid}
        />
      )}
      <TeamUndo.Component
        offer={offer}
        undoFor={(ROOM_UNDO_SECONDS - 1) * 1000}
        onUndo={undo}
        onDone={() => setOffer(null)}
      />
      <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {said}
      </p>
    </TeamDragContext>
  );
}
