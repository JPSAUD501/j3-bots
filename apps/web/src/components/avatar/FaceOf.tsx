// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BotId } from "@j3-bots/contracts";
import { use } from "react";
import { useBotFaces } from "../../app/context";
import { cn } from "../../lib/cn";
import { AvatarsAsleep, BotAvatar } from "./BotAvatar";

/**
 * One bot's face, still, by id: a bot deleted since is a plain disc, as its
 * name is "A deleted bot". The words beside it name the bot.
 */
export function FaceOf({
  botId,
  size,
  cutout = false,
}: {
  botId: BotId;
  size: number;
  cutout?: boolean;
}) {
  const bot = useBotFaces().get(botId);
  const asleep = use(AvatarsAsleep);
  if (bot === undefined) {
    return (
      <span
        aria-hidden
        className={cn(
          "inline-block shrink-0 rounded-pill bg-muted-strong",
          cutout && "ring-2 ring-[var(--avatar-cutout,var(--background))]",
        )}
        style={{ width: size, height: size }}
      />
    );
  }
  return (
    <BotAvatar
      avatar={bot.profile.avatar}
      seed={bot.id}
      state={asleep ? "offline" : "idle"}
      size={size}
      still
      cutout={cutout}
    />
  );
}
