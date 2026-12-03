// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Notice, PinKey } from "@j3-bots/contracts";
import type { PresentationContext } from "./status.ts";
import { listFormat } from "../presentation/intl.ts";

/** A bot's change to the Pinned strip (decision 0132). */
export type PinsNotice = Extract<Notice, { readonly _tag: "pins-changed" }>;

/** A stretch of a sentence: a name is `strong`, drawn apart from the words around it. */
export interface PinsRun {
  readonly text: string;
  readonly strong: boolean;
}

/** A pins sentence: `runs` to draw, `text` to read aloud. */
export interface PinsLine {
  readonly runs: ReadonlyArray<PinsRun>;
  readonly text: string;
}

/**
 * What a pin is called now: its bot's, room's or app's name, or a word for
 * one deleted since.
 */
export function pinName(key: PinKey, ctx: PresentationContext): string {
  const { t } = ctx.i18n;
  switch (key._tag) {
    case "bot":
      return ctx.botName(key.botId) ?? t("eventLine.deletedBot");
    case "room":
      return ctx.roomName(key.roomId) ?? t("eventLine.deletedRoom");
    case "app":
      return ctx.appName(key.appId) ?? t("eventLine.deletedApp");
  }
}

type Slot = "bot" | "pinned" | "unpinned";
interface SlotRef {
  readonly slot: Slot;
}

/**
 * A pins notice as its line says it: "Lia pinned Shopping list", "Lia
 * unpinned Board games and Pantry", "Lia rearranged Pinned", each name strong.
 * Things are named as they are now, so a rename shows.
 */
export function pinsLine(notice: PinsNotice, ctx: PresentationContext): PinsLine {
  const { i18n } = ctx;
  const bot: SlotRef = { slot: "bot" };
  const pinned: SlotRef = { slot: "pinned" };
  const unpinned: SlotRef = { slot: "unpinned" };
  const hasPinned = notice.pinned.length > 0;
  const hasUnpinned = notice.unpinned.length > 0;
  const sentence = ((): ReadonlyArray<string | SlotRef> => {
    if (hasPinned && hasUnpinned)
      return notice.moved
        ? i18n.parts("pinsLine.bothMoved", { bot, pinned, unpinned })
        : i18n.parts("pinsLine.both", { bot, pinned, unpinned });
    if (hasPinned)
      return notice.moved
        ? i18n.parts("pinsLine.pinnedMoved", { bot, pinned })
        : i18n.parts("pinsLine.pinned", { bot, pinned });
    if (hasUnpinned)
      return notice.moved
        ? i18n.parts("pinsLine.unpinnedMoved", { bot, unpinned })
        : i18n.parts("pinsLine.unpinned", { bot, unpinned });
    return i18n.parts("pinsLine.moved", { bot });
  })();
  const list = (keys: ReadonlyArray<PinKey>) =>
    listFormat(i18n.locale, { type: "conjunction" })
      .formatToParts(keys.map((key) => pinName(key, ctx)))
      .map((part) => ({ text: part.value, strong: part.type === "element" }));
  const values: Record<Slot, ReadonlyArray<PinsRun>> = {
    bot: [{ text: ctx.botName(notice.botId) ?? i18n.t("bot.unknown"), strong: true }],
    pinned: list(notice.pinned),
    unpinned: list(notice.unpinned),
  };
  const runs = sentence.flatMap((part): ReadonlyArray<PinsRun> =>
    typeof part === "string" ? [{ text: part, strong: false }] : values[part.slot],
  );
  return { runs, text: runs.map((run) => run.text).join("") };
}
