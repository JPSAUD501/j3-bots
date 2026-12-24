// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  SCREEN_QUESTION_MARGIN,
  type ScreenBeside,
  type ScreenBot,
  type ScreenPhase,
  type ScreenSpot,
} from "@j3-bots/desktop-bridge/screen";
import { resolveAvatar, speech, speechText } from "@j3-bots/design-tokens";
import {
  type ReactNode,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useI18n } from "../app/context";
import { BotAvatar } from "../components/avatar/BotAvatar";
import { cn } from "../lib/cn";
import { LevelBars } from "../record/LevelBars";
import { useAnswer } from "./arming";
import type { EarsState } from "./ears";
import { Beak, NOTE_ROOM, noteLook } from "./Speech";

/** What asks the person something, or shows them a step. */
export type Asks = Extract<ScreenPhase, { readonly _tag: "asking" | "yours" }>;

/** Where the beak of a question `beside` something meets the question's edge, once that has this size. */
const beakAt = ({ side, beak }: ScreenBeside, size: { width: number; height: number }) => {
  const along = beak - SCREEN_QUESTION_MARGIN;
  return (
    {
      below: { x: along, y: 0 },
      above: { x: along, y: size.height },
      right: { x: 0, y: along },
      left: { x: size.width, y: along },
    } satisfies Record<ScreenBeside["side"], ScreenSpot>
  )[side];
};

/**
 * The bot asks about a part of the screen, or shows the person a step there,
 * beside the frame around it: the bar itself, which has left its place, with
 * what the bot had to say of that part. It is seen once the app put its
 * window there, which its size decides.
 */
export function QuestionBeside({
  bot,
  phase,
  beside,
  ears,
  aloud,
  onMicrophone,
  onAnswer,
  onSize,
}: {
  readonly bot: ScreenBot;
  readonly phase: Asks;
  readonly beside: ScreenBeside | null;
  readonly ears: EarsState;
  /** What they can say instead; null while nothing hears them. */
  readonly aloud: string | null;
  readonly onMicrophone: () => void;
  readonly onAnswer: (yes: boolean) => void;
  /** Its size, with the room around it. */
  readonly onSize: (size: { readonly width: number; readonly height: number }) => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const { answer, onKeyDown } = useAnswer(onAnswer, beside !== null);
  const root = useRef<HTMLDivElement>(null);
  const sized = useEffectEvent(onSize);
  useEffect(() => {
    const element = root.current;
    if (element === null) return;
    const observer = new ResizeObserver(() => {
      const { offsetWidth: width, offsetHeight: height } = element;
      if (width > 0 && height > 0) sized({ width, height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const { color } = resolveAvatar(bot.avatar);
  const screenHeight = window.screen.height;
  const card = useRef<HTMLDivElement>(null);
  const [beak, setBeak] = useState<ScreenSpot | null>(null);
  useLayoutEffect(() => {
    const element = card.current;
    if (element === null || beside === null) return;
    setBeak(beakAt(beside, { width: element.offsetWidth, height: element.offsetHeight }));
  }, [beside]);
  const question = phase._tag === "asking" ? phase.text : null;
  const words = phase.told ?? question ?? t("screenBar.yours");
  return (
    <div
      ref={root}
      data-own
      className="absolute top-0 left-0 w-max text-sm"
      style={{
        padding: SCREEN_QUESTION_MARGIN,
        visibility: beside === null ? "hidden" : "visible",
        // The avatar's pupil says it is visible itself.
        opacity: beside === null ? 0 : undefined,
      }}
    >
      <div className="relative">
        <div
          ref={card}
          role="group"
          aria-labelledby={id}
          className="w-max"
          style={{
            ...noteLook(color, screenHeight),
            maxWidth: speechText(screenHeight).answered,
            padding: `${NOTE_ROOM.top}px ${NOTE_ROOM.side - 6}px ${NOTE_ROOM.bottom}px`,
          }}
          onKeyDown={onKeyDown}
        >
          <div id={id} role="alert" className="flex gap-2 pe-1.5">
            <BotAvatar avatar={bot.avatar} seed={bot.id} state="waiting" size={24} />
            <p className="min-w-0 text-balance break-words">{words}</p>
          </div>
          {/* A question that leaves the answers no room beside it has them on a line of their own. */}
          <div className="ms-8 mt-2 flex flex-wrap items-center justify-end gap-1.5">
            {question !== null && question !== words && (
              <p role="alert" className="me-auto min-w-0 pe-2.5 break-words">
                {question}
              </p>
            )}
            <span className="flex flex-wrap items-center justify-end gap-1.5">
              {ears._tag === "on" && <Hears ears={ears} onClick={onMicrophone} />}
              {aloud !== null && <span className="pe-1 text-[15px] font-normal">{aloud}</span>}
              <AnswerButton onClick={() => answer(false)}>
                {t(question === null ? "screenBar.stop" : "screenBar.notNow")}
              </AnswerButton>
              <AnswerButton yes onClick={() => answer(true)}>
                {t(question === null ? "screenBar.did" : "screenBar.yes")}
              </AnswerButton>
            </span>
          </div>
        </div>
        {beside !== null && beak !== null && <Beak color={color} side={beside.side} at={beak} />}
      </div>
    </div>
  );
}

/** That the person is heard, and how loud: a press turns the microphone off. */
function Hears({
  ears,
  onClick,
}: {
  readonly ears: Extract<EarsState, { readonly _tag: "on" }>;
  readonly onClick: () => void;
}) {
  const { t } = useI18n();
  const label = t("screenBar.microphone.off");
  return (
    <button
      type="button"
      aria-label={label}
      title={ears.by === null ? label : t("screenBar.microphone.heardBy", { account: ears.by })}
      className={cn(
        "pressable pressable-round flex size-7 items-center justify-center rounded-pill focus-visible:outline-2",
        !ears.takes && "opacity-60",
      )}
      style={{ color: speech.answer, outlineColor: speech.answer }}
      onClick={onClick}
    >
      <LevelBars level={ears.level} label={t("recorder.voice")} className="h-4 gap-0.5" />
    </button>
  );
}

/** One answer on a note, whose colors are not the theme's. */
function AnswerButton({
  yes = false,
  onClick,
  children,
}: {
  readonly yes?: boolean;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      className="pressable h-9 shrink-0 rounded-pill px-4 text-[15px] font-semibold focus-visible:outline-2"
      style={{
        background: yes ? speech.answer : speech.light,
        color: yes ? speech.light : speech.answer,
        outlineColor: speech.answer,
      }}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
