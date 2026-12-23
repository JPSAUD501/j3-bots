// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BotId } from "@j3-bots/contracts";
import { MonitorIcon } from "lucide-react";
import { useI18n } from "../app/context";
import { DesktopOffer } from "./DesktopOffer";

/**
 * Where a bot's offer to do something on the person's screen leads (decision
 * 0192): `here`, to the bar the desktop app opens at the top of the screen;
 * `elsewhere`, where there is none, to the app on their computer.
 */
export type OpenScreen =
  | { readonly _tag: "here"; readonly open: (botId: BotId, goal: string | null) => void }
  | { readonly _tag: "elsewhere" };

/** Where an offer leads, with the shell's own way in when it has one. */
export const openScreenWith = (
  open: ((botId: BotId, goal: string | null) => void) | undefined,
): OpenScreen => (open === undefined ? { _tag: "elsewhere" } : { _tag: "here", open });

/** The offer of `botId` to do `goal` on the screen: the bar opens with it written, and nothing starts by itself. */
export function ScreenOffer({
  botId,
  goal,
  screen,
}: {
  readonly botId: BotId;
  readonly goal: string | null;
  readonly screen: OpenScreen;
}) {
  const { t } = useI18n();
  return (
    <DesktopOffer
      icon={MonitorIcon}
      label={t("message.offer.useScreen")}
      elsewhere={t("message.offer.useScreen.elsewhere")}
      onPress={screen._tag === "here" ? () => screen.open(botId, goal) : null}
    />
  );
}
