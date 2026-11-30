// SPDX-License-Identifier: AGPL-3.0-or-later
import type { EntryTarget } from "@j3-bots/contracts";

/** Whether two targets are the same conversation, the same room or the same Telegram conversation. */
export const sameTarget = (a: EntryTarget, b: EntryTarget): boolean => {
  switch (a._tag) {
    case "conversation":
    case "telegram":
      return b._tag === a._tag && a.botId === b.botId;
    case "room":
      return b._tag === "room" && a.roomId === b.roomId;
  }
};
