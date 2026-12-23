// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BotId } from "@j3-bots/contracts";
import type { ScreenOffered } from "@j3-bots/desktop-bridge/screen";
import { HandHelpingIcon } from "lucide-react";
import { useI18n } from "../app/context";
import { DesktopOffer } from "./DesktopOffer";

/**
 * Where a bot's offer to do something on the person's screen leads (decision
 * 0192): `here`, to the bar the desktop app opens at the top of the screen;
 * `elsewhere`, where there is none, to the app on their computer.
 */
export type OpenScreen =
  | { readonly _tag: "here"; readonly open: OpenBot }
  | { readonly _tag: "elsewhere" };

/** Puts a bot on the screen, at what it offered when that was pressed. */
export type OpenBot = (botId: BotId, offer: ScreenOffered | null) => void;

/** Where an offer leads, with the shell's own way in when it has one. */
export const openScreenWith = (open: OpenBot | undefined): OpenScreen =>
  open === undefined ? { _tag: "elsewhere" } : { _tag: "here", open };

/** The offer of `botId` to do something on the screen: pressing it asks for that. */
export function ScreenOffer({
  botId,
  offer,
  screen,
}: {
  readonly botId: BotId;
  readonly offer: ScreenOffered | null;
  readonly screen: OpenScreen;
}) {
  const { t } = useI18n();
  return (
    <DesktopOffer
      icon={HandHelpingIcon}
      label={t("message.offer.useScreen")}
      elsewhere={t("message.offer.useScreen.elsewhere")}
      onPress={screen._tag === "here" ? () => screen.open(botId, offer) : null}
    />
  );
}
