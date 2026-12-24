// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BotSkin } from "@j3-bots/design-tokens";
import type { CSSProperties } from "react";

/** What takes a press on a surface the system drags the window by. */
export const noDrag = "[-webkit-app-region:no-drag]";

/** The colors of a surface made of the bot itself, for what is on it. */
export const skinColors = ({
  fill,
  ink,
  soft,
}: BotSkin): CSSProperties & Record<`--${string}`, string> => ({
  color: "var(--skin-ink)",
  "--skin-fill": fill,
  "--skin-ink": ink,
  "--skin-soft": soft,
});
