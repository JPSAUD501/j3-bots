// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Avatar, LittleOne } from "@j3-bots/contracts";
import { littleOneState, stillLittle } from "@j3-bots/client-runtime/presentation";
import { littleOneText } from "@j3-bots/client-runtime/wording";
import { resolveAvatar } from "@j3-bots/design-tokens";
import { ChevronRightIcon } from "lucide-react";
import { type CSSProperties, useLayoutEffect, useRef } from "react";
import { useI18n } from "../app/context";
import { cn } from "../lib/cn";
import { touchTarget } from "../lib/touchTarget";
import { AVATAR_VIEW_BOX, AvatarParts, painter } from "./avatar/BotAvatar";
import { LiveMark } from "./LiveMark";
import { Icon } from "./ui/icon";

/**
 * A little one of the bot whose look is `avatar`, standing still at `size`
 * px: grey once it failed, as under the bot's face.
 */
export function StillLittle({
  avatar,
  failed,
  size,
}: {
  readonly avatar: Avatar;
  readonly failed: boolean;
  readonly size: number;
}) {
  const { shape, color } = resolveAvatar(avatar);
  const svg = useRef<SVGSVGElement>(null);
  useLayoutEffect(() => {
    const element = svg.current;
    if (element === null) return;
    painter(
      element,
      () => size,
      () => shape,
      true,
    )(stillLittle(failed));
  }, [shape, size, failed]);
  const colors: CSSProperties & Record<"--avatar-body" | "--avatar-rim", string> = failed
    ? { "--avatar-body": "var(--little-failed)", "--avatar-rim": "var(--little-failed-rim)" }
    : { "--avatar-body": `var(--bot-little-${color})`, "--avatar-rim": `var(--bot-${color})` };
  return (
    <svg
      ref={svg}
      aria-hidden
      width={size}
      height={size}
      viewBox={AVATAR_VIEW_BOX}
      style={colors}
      className="avatar shrink-0 overflow-visible"
    >
      <AvatarParts shape={shape} little />
    </svg>
  );
}

/**
 * A little one in a list, as a turn's steps are listed: its still face, its
 * line in full, and how it stands. One whose history can be read is a button
 * that opens it, with a chevron; any other only tells.
 */
export function LittleOneRow({
  one,
  avatar,
  onOpen,
}: {
  readonly one: LittleOne;
  readonly avatar: Avatar;
  /** Opens a little one's history; null where none opens. */
  readonly onOpen: ((one: LittleOne) => void) | null;
}) {
  const i18n = useI18n();
  const label = littleOneText(one, i18n);
  const state = littleOneState(one);
  const parts = (
    <>
      <span className="flex h-4 shrink-0 items-center">
        <StillLittle avatar={avatar} failed={state === "failed"} size={16} />
      </span>
      <span className="min-w-0 flex-1 wrap-break-word">{label}</span>
      {state === "working" && (
        <span className="flex h-4 items-center">
          <LiveMark />
        </span>
      )}
      {state === "failed" && (
        <span className="shrink-0 text-blocked">{i18n.t("littleOnes.failed")}</span>
      )}
    </>
  );
  return (
    <li className="py-0.5 text-xs">
      {onOpen !== null && one.opens === true ? (
        <button
          type="button"
          data-place={one.id}
          aria-label={i18n.t("littleOne.open", { label })}
          onClick={() => onOpen(one)}
          className={cn(
            "pressable -ms-1 flex min-h-7 w-full items-start gap-2 rounded-md px-1 py-1 text-start hover:bg-muted",
            touchTarget,
          )}
        >
          {parts}
          <Icon
            icon={ChevronRightIcon}
            size="sm"
            className="text-muted-foreground rtl:-scale-x-100"
          />
        </button>
      ) : (
        <div className="flex min-h-7 items-start gap-2 py-1">{parts}</div>
      )}
    </li>
  );
}
