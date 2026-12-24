// SPDX-License-Identifier: AGPL-3.0-or-later
import { type IntentResult, refusedWith } from "@j3-bots/client-runtime";
import { ROOM_MEMBERS, rosterKeyText, roomStopFailed } from "@j3-bots/client-runtime/presentation";
import { useJ3Client } from "@j3-bots/client-runtime/react";
import type { Bot, Room, RosterItemKey } from "@j3-bots/contracts";
import { useNavigation } from "@react-navigation/native";
import { useCallback } from "react";
import { useI18n } from "../i18n.ts";
import type { Navigation } from "../navigation.tsx";
import { useSay } from "../toast.tsx";

/**
 * Leaves the screen of a bot or room for the roster, where nothing is open:
 * before it is deleted, so the screen never shows it gone, and as it is marked
 * unread. Another's screen stays, as when a bot is deleted from the roster
 * beside the conversation of another.
 */
export const useLeaveScreenOf = () => {
  const navigation = useNavigation<Navigation>();
  return useCallback(
    (item: RosterItemKey) => {
      const { routes, index } = navigation.getState();
      const params = routes[index]?.params;
      const shown = params !== undefined && "item" in params ? params.item : undefined;
      if (shown !== undefined && rosterKeyText(shown) === rosterKeyText(item)) {
        navigation.popTo("roster", { item: undefined });
      }
    },
    [navigation],
  );
};

/** What the details do to a bot. Each says in a toast what did not happen. */
export function useBotActions() {
  const client = useJ3Client();
  const { t } = useI18n();
  const say = useSay();
  const leaveScreenOf = useLeaveScreenOf();
  const stopped = (bot: Bot) => (result: IntentResult) => {
    if (result._tag === "failed") say(t("details.stopFailed", { name: bot.profile.name }));
    return result._tag === "done";
  };
  return {
    /** Stops the bot's work under way at once: whether the server took it. */
    stop: (bot: Bot): Promise<boolean> => client.stopBot(bot.id).then(stopped(bot)),
    /** Stop, for an AI that ignores it (`Bot.forceStop`): whether the server took it. */
    forceStop: (bot: Bot): Promise<boolean> => client.forceStopBot(bot.id).then(stopped(bot)),
    freshStart: (bot: Bot) =>
      void client
        .freshStart(bot.id)
        .then((result) =>
          say(
            result._tag === "done"
              ? t("details.freshStart.done", { name: bot.profile.name })
              : t("details.freshStart.failed"),
          ),
        ),
    /** The bot goes at once. Resolves once the server answered, whatever it said. */
    remove: (bot: Bot): Promise<void> => {
      leaveScreenOf({ _tag: "bot", botId: bot.id });
      return client.deleteBot(bot.id, false).then((result) => {
        if (result._tag === "failed") say(t("details.deleteFailed", { name: bot.profile.name }));
      });
    },
  };
}

/** What the details and an archived room's conversation do to a room. */
export function useRoomActions() {
  const client = useJ3Client();
  const { t } = useI18n();
  const say = useSay();
  const navigation = useNavigation<Navigation>();
  const leaveScreenOf = useLeaveScreenOf();
  /** Opens the form that gives the room the members it needs. */
  const askForMembers = (room: Room) =>
    navigation.navigate("roomForm", { form: { _tag: "unarchive", roomId: room.id } });
  return {
    /** Stops the work addressed to the room, once the operator confirmed it: whether the server took it. */
    stop: (room: Room): Promise<boolean> =>
      client.stopRoom(room.id).then((result) => {
        if (roomStopFailed(result)) say(t("room.stopFailed", { name: room.name }));
        return result._tag === "done";
      }),
    /** Stop, for a member's AI that ignores the room's Stop: whether the server took it. */
    forceStop: (room: Room): Promise<boolean> =>
      client.forceStopRoom(room.id).then((result) => {
        if (roomStopFailed(result)) say(t("room.stopFailed", { name: room.name }));
        return result._tag === "done";
      }),
    /** Resolves once the server answered, whatever it said. */
    archive: (room: Room): Promise<void> =>
      client.updateRoom(room.id, { archived: true }).then((result) => {
        if (result._tag === "failed") say(t("room.archiveFailed", { name: room.name }));
      }),
    /**
     * Unarchives the room, or opens the form first when it has too few
     * members, as a room left too small by deleted bots does.
     * Resolves like `archive`.
     */
    unarchive: (room: Room): Promise<void> => {
      if (room.members.length < ROOM_MEMBERS.min) {
        askForMembers(room);
        return Promise.resolve();
      }
      return client.updateRoom(room.id, { archived: false }).then((result) => {
        if (result._tag === "done") return;
        if (refusedWith(result, "room-members")) askForMembers(room);
        else say(t("room.unarchiveFailed", { name: room.name }));
      });
    },
    /** The room goes at once. Resolves like `archive`. */
    remove: (room: Room): Promise<void> => {
      leaveScreenOf({ _tag: "room", roomId: room.id });
      return client.deleteRoom(room.id).then((result) => {
        if (result._tag === "failed") say(t("room.deleteFailed", { name: room.name }));
      });
    },
  };
}
