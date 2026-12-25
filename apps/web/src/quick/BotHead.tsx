// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BotItem } from "@j3-bots/client-runtime/presentation";
import { presenceLine } from "@j3-bots/client-runtime/wording";
import type { Bot } from "@j3-bots/contracts";
import { botSkin, resolveAvatar } from "@j3-bots/design-tokens";
import * as DateTime from "effect/DateTime";
import { ArrowUpRightIcon, XIcon } from "lucide-react";
import { type ReactNode, type Ref, type RefObject, useLayoutEffect, useRef, useState } from "react";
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
import "./quick.css";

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

/** The bot's one eye, on the page's one frame loop until quick access has left. */
function HeadEye({
  bot,
  mood,
  shown,
  leaving,
}: {
  readonly bot: Bot;
  readonly mood: Mood;
  readonly shown: boolean;
  readonly leaving: RefObject<boolean>;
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
    const inSight = () => showing.current || leaving.current;
    const still = () => {
      // Out of sight, it stands as it will be found.
      if (!inSight()) face.feel("opening");
      eye.current?.draw(face.still(0));
    };
    const loop = animate({
      size: Number.POSITIVE_INFINITY,
      measure: null,
      moving: inSight,
      throughHolds: true,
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
  }, [face, leaving]);
  useLayoutEffect(() => {
    if (shown && !showing.current && !leaving.current) {
      // It had left, and the page may have drawn no frame since, which would have put it so.
      face.feel("opening");
      eye.current?.draw(face.still(0));
    }
    if (shown && showing.current && lastBot.current !== bot.id) face.become(mood);
    else face.feel(mood);
    lastBot.current = bot.id;
    showing.current = shown;
    running.current?.restate();
  }, [face, bot.id, leaving, mood, shown]);
  return (
    <span ref={box} {...cardFace} {...card.hover} className={cn("shrink-0", noDrag)}>
      <LensEye ref={eye} />
    </span>
  );
}

/**
 * What the bot does, under its name: its room folds and unfolds as it comes,
 * goes or takes more lines, so the name travels to its place instead of
 * jumping there. What the bot is stuck on, or waits for, is said `whole`.
 */
function HeadLine({ text, whole }: { readonly text: string; readonly whole: boolean }) {
  const room = useRef<HTMLDivElement>(null);
  const measure = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const element = measure.current;
    if (element === null) return;
    const fit = () => {
      if (room.current !== null) room.current.style.height = `${element.offsetHeight}px`;
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return (
    <div
      ref={room}
      className="relative flex items-start overflow-hidden text-xs leading-tight transition-[height] duration-(--duration-slide) ease-slide"
    >
      <span
        ref={measure}
        aria-hidden
        className={cn(
          "invisible absolute inset-x-0 top-0",
          whole ? "line-clamp-3 text-balance" : "truncate",
        )}
      >
        {text}
      </span>
      <SwapText text={text} wraps={whole} />
    </div>
  );
}

/**
 * Quick access's head: the bot it talks to, as Helping Hand's bar is the bot.
 * Its color, its eye, its name and one line of what it does; the buttons; and,
 * where there are others to turn to, their faces under it (`children`). One
 * bot becomes another in place: the color passes, the eye blinks into the
 * other's state and the words change, from wherever they were on the way.
 *
 * In its place (`data-in-place`), it is the window's handle: the system drags
 * the window by it. Not on its way there: the system's drag area stays where a
 * layout last had it, and a move that lays nothing out leaves it behind
 * (seen on Electron 44).
 */
export function BotHead({
  ref,
  item,
  shown,
  leaving,
  writing,
  onOpenConversation,
  onClose,
  children,
}: {
  readonly ref?: Ref<HTMLElement>;
  readonly item: BotItem;
  readonly shown: boolean;
  /** Whether it is on its way out, still in sight. */
  readonly leaving: RefObject<boolean>;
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
  // A turn stopped or failed leaves it as free as one that ended well: the server says which it was.
  const did = bot.moment?.finished ?? null;
  const finished = useFinished({
    botId: bot.id,
    busy: bot.state._tag !== "idle",
    did: did === null ? null : DateTime.toEpochMillis(did.at),
  });
  const doing = offline ? null : presenceLine(bot, ctx);
  // The page's own color scheme changes nothing here, so neither does its theme.
  const skin = botSkin(resolveAvatar(bot.profile.avatar).color);
  return (
    <header
      ref={ref}
      style={skinColors(skin)}
      className="skin-passes relative z-10 shrink-0 bg-(--skin-fill) select-none data-in-place:[-webkit-app-region:drag]"
    >
      <div className="flex min-h-13 items-center gap-2.5 py-1.5 ps-3 pe-2.5">
        <HeadEye
          bot={bot}
          mood={offline ? "deaf" : moodOf(bot, finished, writing)}
          shown={shown}
          leaving={leaving}
        />
        <div className="flex min-w-0 flex-1 flex-col">
          <h1 className="flex min-w-0 text-sm leading-tight font-semibold">
            <SwapText text={bot.profile.name} />
          </h1>
          <HeadLine
            text={doing?.text ?? bot.profile.title}
            whole={doing !== null && doing.tone !== "default"}
          />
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
