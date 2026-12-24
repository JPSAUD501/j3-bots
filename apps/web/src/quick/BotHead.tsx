// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BotItem } from "@j3-bots/client-runtime/presentation";
import { presenceLine } from "@j3-bots/client-runtime/wording";
import type { Bot } from "@j3-bots/contracts";
import { botSkin, resolveAvatar } from "@j3-bots/design-tokens";
import { ArrowUpRightIcon, XIcon } from "lucide-react";
import { type ReactNode, type Ref, useLayoutEffect, useRef, useState } from "react";
import { useI18n, usePresentation } from "../app/context";
import { useOffline } from "../components/avatar/mood";
import { animate, type Running } from "../components/avatar/ticker";
import { cardFace, useBotCard } from "../components/BotCard";
import { SwapText } from "../components/SwapText";
import { cn } from "../lib/cn";
import { type Gaze, makeEye, type Mood } from "../skin/eye";
import { useFinished } from "../skin/finished";
import { type EyeHandle, LensEye } from "../skin/LensEye";
import { noDrag, skinColors } from "../skin/skin";
import { Round } from "../skin/SkinButton";

/** How far under the head the pointer may be for the eye to look at it, in px. */
const NEAR = 140;

/** What the eye says of a bot in reach, in the moods Helping Hand's bar has. */
const moodOf = ({ state }: Bot, finished: boolean, writing: boolean): Mood => {
  switch (state._tag) {
    case "waiting":
      return "asking";
    case "blocked":
      return "problem";
    case "thinking":
      return state.typing ? "telling" : "thinking";
    case "working":
      return state.typing ? "telling" : "doing";
    case "idle":
      if (finished) return "done";
      // It looks down, at what the person writes to it.
      return writing ? "telling" : "listening";
  }
};

/** Whether the bot is at something, as `useFinished` follows it: each bot by itself. */
const busyOf = ({ id, state }: Bot): string =>
  `${id} ${state._tag === "thinking" || state._tag === "working" ? "busy" : state._tag}`;

/** The bot's one eye, on the page's one frame loop for as long as quick access shows. */
function HeadEye({
  bot,
  mood,
  shown,
}: {
  readonly bot: Bot;
  readonly mood: Mood;
  readonly shown: boolean;
}) {
  const eye = useRef<EyeHandle>(null);
  const box = useRef<HTMLSpanElement>(null);
  const running = useRef<Running>(null);
  const card = useBotCard(bot.id);
  const [face] = useState(() => makeEye("opening"));
  const showing = useRef(shown);
  const lastBot = useRef(bot.id);
  useLayoutEffect(() => {
    let gaze: Gaze | null = null;
    const look = (event: PointerEvent) => {
      const foot = box.current?.getBoundingClientRect().bottom ?? 0;
      gaze =
        event.clientY - foot < NEAR
          ? (eye.current?.towards(event.clientX, event.clientY) ?? null)
          : null;
    };
    const forget = () => {
      gaze = null;
    };
    const still = () => eye.current?.draw(face.still(0));
    const loop = animate({
      size: Number.POSITIVE_INFINITY,
      measure: null,
      moving: () => showing.current,
      step: (seconds) => eye.current?.draw(face.step(seconds, 0, gaze)),
      rest: still,
      still,
    });
    running.current = loop;
    still();
    window.addEventListener("pointermove", look);
    document.documentElement.addEventListener("pointerleave", forget);
    return () => {
      loop.stop();
      window.removeEventListener("pointermove", look);
      document.documentElement.removeEventListener("pointerleave", forget);
    };
  }, [face]);
  useLayoutEffect(() => {
    if (lastBot.current !== bot.id) face.blink();
    lastBot.current = bot.id;
    showing.current = shown;
    face.feel(shown ? mood : "opening");
    running.current?.restate();
  }, [face, bot.id, mood, shown]);
  return (
    <span ref={box} {...cardFace} {...card.hover} className={cn("shrink-0", noDrag)}>
      <LensEye ref={eye} />
    </span>
  );
}

/**
 * Quick access's head: the bot it talks to, as Helping Hand's bar is the bot.
 * Its color, its eye, its name and one line of what it does; the buttons; and,
 * where there are others to turn to, their faces under it (`children`). One
 * bot becomes another in place: the color passes, the eye blinks into the
 * other's state and the words change, from wherever they were on the way.
 *
 * It is the window's handle: the system drags the window by it.
 */
export function BotHead({
  ref,
  item,
  shown,
  writing,
  onOpenConversation,
  onClose,
  children,
}: {
  readonly ref?: Ref<HTMLElement>;
  readonly item: BotItem;
  readonly shown: boolean;
  /** The person has something written to it. */
  readonly writing: boolean;
  readonly onOpenConversation: () => void;
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  const ctx = usePresentation();
  const { t } = useI18n();
  const { bot } = item;
  const offline = useOffline();
  const finished = useFinished(busyOf(bot), `${bot.id} busy`, `${bot.id} idle`);
  const line = (offline ? null : presenceLine(bot, ctx)?.text) ?? bot.profile.title;
  // The page's own color scheme changes nothing here, so neither does its theme.
  const skin = botSkin(resolveAvatar(bot.profile.avatar).color);
  return (
    <header
      ref={ref}
      style={skinColors(skin)}
      className="skin-passes relative z-10 shrink-0 bg-(--skin-fill) select-none [-webkit-app-region:drag]"
    >
      <div className="flex min-h-13 items-center gap-2.5 ps-3 pe-2.5">
        <HeadEye bot={bot} mood={offline ? "deaf" : moodOf(bot, finished, writing)} shown={shown} />
        <div className="flex min-w-0 flex-1 flex-col">
          <h1 className="flex min-w-0 text-sm font-semibold">
            <SwapText text={bot.profile.name} />
          </h1>
          {line !== "" && <SwapText text={line} className="text-xs" />}
        </div>
        <span className="flex shrink-0 items-center gap-1">
          <Round
            icon={ArrowUpRightIcon}
            label={t("quickAccess.openConversation")}
            onClick={onOpenConversation}
          />
          <Round icon={XIcon} label={t("quickAccess.close")} shortcut="Escape" onClick={onClose} />
        </span>
      </div>
      {children}
    </header>
  );
}
