// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Bot, RosterItem } from "@j3-bots/contracts";
import { rosterKeyOf } from "@j3-bots/client-runtime/presentation";
import { UsersIcon } from "lucide-react";
import { useBots, useI18n } from "../../app/context";
import { BotAvatar } from "../avatar/BotAvatar";
import { RoomAvatar } from "../avatar/RoomAvatar";
import { Icon } from "../ui/icon";
import { MenuItem, MenuSeparator, MenuSubmenu } from "../ui/menu";
import { useTeamDrag } from "./TeamDrag";

/**
 * Form a room with: the bots and the rooms this bot can be put with, as a
 * drop on them would (decision 0188). A full room shows, and turns it down.
 * Only from a server that forms rooms so. Its code loads after the roster
 * shows (`TeamDrag`).
 */
export function FormRoomRows({ bot }: { readonly bot: Bot }) {
  const { t } = useI18n();
  const bots = useBots();
  const { teams } = useTeamDrag();
  if (teams === null) return null;
  const shown = teams.items.filter((item) =>
    item._tag === "bot" ? !item.bot.hidden : !item.room.hidden,
  );
  const choices = shown.flatMap((item) => {
    const key = rosterKeyOf(item);
    const outcome = teams.outcome(bot.id, key);
    return outcome._tag === "none" ? [] : [{ item, key, full: outcome._tag === "full" }];
  });
  const byName = (a: (typeof choices)[number], b: (typeof choices)[number]) =>
    nameOf(a.item).localeCompare(nameOf(b.item));
  const botChoices = choices.filter((choice) => choice.item._tag === "bot").sort(byName);
  const roomChoices = choices.filter((choice) => choice.item._tag === "room").sort(byName);
  if (choices.length === 0) return null;
  return (
    <MenuSubmenu icon={<Icon icon={UsersIcon} />} label={t("teamDrag.formWith")}>
      {botChoices.map(({ item, key }) =>
        item._tag === "bot" ? (
          <MenuItem
            key={item.bot.id}
            icon={
              <BotAvatar
                avatar={item.bot.profile.avatar}
                seed={item.bot.id}
                state="idle"
                size={20}
                still
              />
            }
            onClick={() => teams.put(bot.id, key)}
          >
            <span className="truncate">{item.bot.profile.name}</span>
          </MenuItem>
        ) : null,
      )}
      {botChoices.length > 0 && roomChoices.length > 0 && <MenuSeparator />}
      {roomChoices.map(({ item, key, full }) =>
        item._tag === "room" ? (
          <MenuItem
            key={item.room.id}
            icon={
              <RoomAvatar
                members={item.room.members.flatMap((id) => {
                  const member = bots.get(id);
                  return member === undefined ? [] : [{ id, avatar: member.profile.avatar }];
                })}
                size={20}
              />
            }
            disabled={full}
            {...(full ? { hint: t("teamDrag.full", { room: item.room.name }) } : {})}
            onClick={() => teams.put(bot.id, key)}
          >
            <span className="truncate">{item.room.name}</span>
          </MenuItem>
        ) : null,
      )}
    </MenuSubmenu>
  );
}

const nameOf = (item: RosterItem) => (item._tag === "bot" ? item.bot.profile.name : item.room.name);
