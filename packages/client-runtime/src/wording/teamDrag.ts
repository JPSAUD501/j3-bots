// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Bot, BotId, Room, RoomId, RosterItemKey } from "@j3-bots/contracts";
import type { I18n } from "@j3-bots/i18n";
import { type DropOutcome, standInName } from "../presentation/teamForming.ts";

/**
 * What putting bots together asks of the server (decision 0188): a room of
 * two is formed, or a bot joins a room; for a few seconds either is taken back.
 */
export interface TeamIntents {
  /** Forms a room of `members`, called `name` until they name it; the room, or null when it failed. */
  readonly form: (members: readonly [BotId, BotId], name: string) => Promise<Room | null>;
  /** The bot joins the room; the room, or null when it failed. */
  readonly join: (roomId: RoomId, botId: BotId) => Promise<Room | null>;
  /** Deletes a room just formed; whether it was. */
  readonly undoForm: (roomId: RoomId) => Promise<boolean>;
  /** Takes a join back while the bot has not been woken. */
  readonly undoJoin: (roomId: RoomId, botId: BotId) => Promise<"undone" | "too-late" | "failed">;
}

/**
 * What a drop just did, which Undo takes back while the bots have not been
 * woken: a room formed, or a bot that joined one. A drop that failed says
 * so, with nothing to undo. `id` tells one offer from the next.
 */
export type UndoOffer =
  | { readonly _tag: "formed"; readonly id: number; readonly text: string; readonly roomId: RoomId }
  | {
      readonly _tag: "joined";
      readonly id: number;
      readonly text: string;
      readonly roomId: RoomId;
      readonly botId: BotId;
    }
  | { readonly _tag: "failed"; readonly text: string };

/** What a drop or an Undo leaves: what the bar offers now, if anything, and what is announced. */
export interface TeamAnswer {
  readonly offer: UndoOffer | null;
  readonly said: string;
}

interface TeamWords {
  readonly i18n: I18n;
  /** A bot's or room's name as the roster shows it. */
  readonly nameOf: (key: RosterItemKey) => string;
}

let offers = 0;

/**
 * Asks the server for what dropping `held` with `outcome` does, and says what
 * came of it. Null for a drop that asks nothing (`none`).
 */
export function putTogether(
  intents: TeamIntents,
  held: Bot,
  outcome: DropOutcome,
  { i18n: { t, locale }, nameOf }: TeamWords,
): Promise<TeamAnswer> | null {
  switch (outcome._tag) {
    case "form": {
      const names = outcome.members.map((id) => nameOf({ _tag: "bot", botId: id }));
      const name = standInName(names, locale);
      return intents.form(outcome.members, name).then((room) => {
        if (room === null) return failed(t("teamDrag.formFailed"));
        const text = t("teamDrag.formed", { names: name });
        offers += 1;
        return { offer: { _tag: "formed", id: offers, text, roomId: room.id }, said: text };
      });
    }
    case "join": {
      const room = nameOf({ _tag: "room", roomId: outcome.roomId });
      const bot = held.profile.name;
      return intents.join(outcome.roomId, held.id).then((joined) => {
        if (joined === null) return failed(t("teamDrag.joinFailed", { bot, room }));
        const text = t("teamDrag.joined", { bot, room });
        offers += 1;
        return {
          offer: { _tag: "joined", id: offers, text, roomId: outcome.roomId, botId: held.id },
          said: text,
        };
      });
    }
    case "full":
      return Promise.resolve({
        offer: null,
        said: t("teamDrag.full", { room: nameOf({ _tag: "room", roomId: outcome.roomId }) }),
      });
    case "none":
      return null;
  }
}

/** Takes back what `offer` did, and says whether it could. */
export function takeBack(
  intents: TeamIntents,
  offer: Exclude<UndoOffer, { readonly _tag: "failed" }>,
  { t }: I18n,
): Promise<TeamAnswer> {
  const answer = (undone: boolean): TeamAnswer =>
    undone ? { offer: null, said: t("teamDrag.undone") } : failed(t("teamDrag.undoFailed"));
  return offer._tag === "formed"
    ? intents.undoForm(offer.roomId).then(answer)
    : intents.undoJoin(offer.roomId, offer.botId).then((result) => answer(result === "undone"));
}

const failed = (text: string): TeamAnswer => ({ offer: { _tag: "failed", text }, said: text });
