// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BotPlacement, IntentResult, RoomChanges } from "@j3-bots/client-runtime";
import type { BotItem } from "@j3-bots/client-runtime/presentation";
import { useJ3Client } from "@j3-bots/client-runtime/react";
import { type Bot, type Room, SECTION_NAME_LENGTH, type Section } from "@j3-bots/contracts";
import { useAskName, useConfirm } from "../confirm.tsx";
import { useLeaveScreenOf } from "../details/actions.ts";
import { useI18n } from "../i18n.ts";
import { useBots } from "../presentation.tsx";
import { useSay } from "../toast.tsx";

/**
 * Where the operator puts a bot in the roster: pinned, behind the scenes, back in the list,
 * made the primary bot or moved between sections, and whether its
 * conversation reads as unread. Each shows at once, offline too; one the
 * server refuses goes back to how it was, and a toast says so.
 */
export function useBotPlacing() {
  const client = useJ3Client();
  const { t } = useI18n();
  const confirm = useConfirm();
  const askName = useAskName();
  const bots = useBots();
  const failing = useChangeFailed();
  const leaveScreenOf = useLeaveScreenOf();
  const place = (bot: Bot, placement: BotPlacement) =>
    void client.placeBot(bot.id, placement).then(failing(bot.profile.name));
  return {
    pin: (bot: Bot) => place(bot, { pinned: true }),
    unpin: (bot: Bot) => place(bot, { pinned: false }),
    moveBackstage: (bot: Bot) => place(bot, { hidden: true }),
    bringBack: (bot: Bot) => place(bot, { hidden: false }),
    /** Into the section, or out of the one it is in with null. */
    move: (bot: Bot, section: Section | null) => place(bot, { sectionId: section?.id ?? null }),
    /** Asks for the new section's name, then creates it with the bot in it. */
    moveToNew: (bot: Bot) =>
      askName({
        title: t("roster.section.new.title"),
        label: t("roster.section.name"),
        placeholder: t("roster.section.name.placeholder"),
        initial: "",
        maxLength: SECTION_NAME_LENGTH,
        cancel: t("roster.section.name.cancel"),
        confirm: t("roster.section.new.confirm"),
        onConfirm: (name) => void client.createSection(name, bot.id).made.then(failing(name)),
      }),
    /** Through the latest entry the roster previews, as opening the conversation would. */
    markRead: (item: BotItem) => {
      const order = item.lastEntry?.order ?? null;
      if (order === null) return;
      void client
        .markRosterRead({ _tag: "conversation", botId: item.bot.id }, order)
        .then(failing(item.bot.profile.name));
    },
    /** Leaves the conversation first when it is open beside the roster: what is on screen is read. */
    markUnread: (bot: Bot) => {
      leaveScreenOf({ _tag: "bot", botId: bot.id });
      void client
        .markUnread({ _tag: "conversation", botId: bot.id })
        .then(failing(bot.profile.name));
    },
    /**
     * Makes `bot` the one primary bot; the server clears the one before in the
     * same step. Replacing another asks first, naming the bot that stops being
     * primary.
     */
    makePrimary: (bot: Bot) => {
      const previous = [...bots.values()].find((each) => each.primary && each.id !== bot.id);
      if (previous === undefined) {
        place(bot, { primary: true });
        return;
      }
      const name = bot.profile.name;
      const before = previous.profile.name;
      confirm({
        title: t("roster.replacePrimary.title", { name }),
        body: t("roster.replacePrimary.body", { name, previous: before }),
        cancel: t("roster.replacePrimary.cancel", { previous: before }),
        confirm: t("roster.replacePrimary.confirm", { name }),
        tone: "primary",
        onConfirm: () => place(bot, { primary: true }),
      });
    },
  };
}

/**
 * Where the operator puts a room in the roster: pinned at the top of the
 * list, behind the scenes, or back in the list. As with a bot, each shows at
 * once, and a toast says when it did not take.
 */
export function useRoomPlacing() {
  const client = useJ3Client();
  const failing = useChangeFailed();
  const place = (room: Room, changes: RoomChanges) =>
    void client.updateRoom(room.id, changes).then(failing(room.name));
  return {
    pin: (room: Room) => place(room, { pinned: true }),
    unpin: (room: Room) => place(room, { pinned: false }),
    moveBackstage: (room: Room) => place(room, { hidden: true }),
    bringBack: (room: Room) => place(room, { hidden: false }),
  };
}

/** What the operator does to a section itself: rename it, or delete it and keep its bots. */
export function useSectionActions() {
  const client = useJ3Client();
  const { t } = useI18n();
  const failing = useChangeFailed();
  const confirm = useConfirm();
  const askName = useAskName();
  return {
    rename: (section: Section) =>
      askName({
        title: t("roster.section.rename.title"),
        label: t("roster.section.name"),
        placeholder: t("roster.section.name.placeholder"),
        initial: section.name,
        maxLength: SECTION_NAME_LENGTH,
        cancel: t("roster.section.name.cancel"),
        confirm: t("roster.section.rename.confirm"),
        onConfirm: (name) =>
          void client.updateSection(section.id, { name }).then(failing(section.name)),
      }),
    /** Asks first, saying its bots stay; they go back to the main list. */
    remove: (section: Section) =>
      confirm({
        title: t("roster.section.delete.title", { section: section.name }),
        body: t("roster.section.delete.body"),
        cancel: t("roster.section.delete.cancel"),
        confirm: t("roster.section.delete"),
        onConfirm: () => void client.deleteSection(section.id).then(failing(section.name)),
      }),
  };
}

/**
 * Says in a toast that a roster change did not take; the roster shows it as
 * it was again. The toast names what the change was to, when one thing: the
 * answer may come long after it, on another screen.
 */
export function useChangeFailed(): (name?: string) => (result: IntentResult<unknown>) => void {
  const { t } = useI18n();
  const say = useSay();
  return (name) => (result) => {
    if (result._tag !== "failed") return;
    say(name === undefined ? t("roster.changeFailed") : t("roster.changeFailed.named", { name }));
  };
}
