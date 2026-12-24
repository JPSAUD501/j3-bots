// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BotItem } from "@j3-bots/client-runtime/presentation";
import { rosterLine } from "@j3-bots/client-runtime/wording";
import type { BotId, RosterItem } from "@j3-bots/contracts";
import {
  type ComponentProps,
  type KeyboardEvent,
  type RefObject,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useI18n, usePresentation } from "../app/context";
import { BotFace } from "../components/avatar/BotFace";
import { Hint } from "../components/ui/tooltip";
import { cn } from "../lib/cn";
import { noDrag } from "../skin/skin";
import { AllBots } from "./AllBots";
import { stripFaces } from "./bots";

/** A face's size in the strip, in px. */
const FACE = 30;
/** How many faces the head holds side by side at the usual text size, until they are measured. */
const USUAL_FITS = 9;

/** How many faces, or the button of the rest, stand side by side in `strip`: they grow with the text. */
function useFits(strip: RefObject<HTMLElement | null>): number {
  const [fits, setFits] = useState(USUAL_FITS);
  useLayoutEffect(() => {
    const element = strip.current;
    if (element === null) return;
    const measure = () => {
      const face = element.querySelector<HTMLElement>("[role=tab]")?.offsetWidth ?? 0;
      if (face === 0) return;
      const gap = Number.parseFloat(getComputedStyle(element).columnGap) || 0;
      setFits(Math.max(2, Math.floor((element.clientWidth + gap) / (face + gap))));
    };
    measure();
    // Larger text makes it taller, so it hears of that as well as of its width.
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [strip]);
  return fits;
}

interface BotStripProps {
  /** Every bot, in the order the strip keeps. */
  readonly bots: ReadonlyArray<BotItem>;
  /** The whole roster, where the list of every bot also finds hidden ones. */
  readonly roster: ReadonlyArray<RosterItem>;
  readonly chosen: BotId;
  readonly onChoose: (botId: BotId) => void;
  /** Whether quick access shows. */
  readonly shown: boolean;
  /** Quick access's card, which the list of every bot stays in. */
  readonly within: RefObject<HTMLElement | null>;
  /** The conversation the faces choose, by its element's id. */
  readonly controls: string;
  /** Where the cursor goes once a bot was chosen. */
  readonly composer: RefObject<HTMLElement | null>;
}

/**
 * The person's bots by their faces, on the color of the one quick access talks
 * to, each in its state as in the list folded to faces: a press talks to that
 * one. The chosen one is the head they stand in, so its place here is empty
 * until another is chosen, and no face ever moves. ← and → move between them,
 * Home and End to the ends, and Enter chooses. Those that do not fit are in
 * the list behind the last button.
 */
export function BotStrip({
  bots,
  roster,
  chosen,
  onChoose,
  shown,
  within,
  controls,
  composer,
}: BotStripProps) {
  const { t } = useI18n();
  const strip = useRef<HTMLDivElement>(null);
  const { faces, more } = stripFaces(bots, chosen, useFits(strip));
  // The face Tab comes to: the one the arrows left it on, else the chosen one.
  const [focused, setFocused] = useState<BotId | null>(null);
  const stop = faces.some(({ bot }) => bot.id === focused) ? focused : chosen;
  const moveFocus = (event: KeyboardEvent<HTMLElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const tabs = [...event.currentTarget.querySelectorAll<HTMLElement>("[role=tab]")];
    const at = tabs.findIndex((tab) => tab === document.activeElement);
    if (at === -1) return;
    const next =
      event.key === "ArrowRight"
        ? tabs[(at + 1) % tabs.length]
        : event.key === "ArrowLeft"
          ? tabs[(at - 1 + tabs.length) % tabs.length]
          : event.key === "Home"
            ? tabs[0]
            : event.key === "End"
              ? tabs.at(-1)
              : undefined;
    if (next === undefined) return;
    event.preventDefault();
    next.focus();
  };
  return (
    <div ref={strip} className="flex min-w-0 flex-1 items-center gap-0.5">
      <div
        role="tablist"
        aria-label={t("quickAccess.bots")}
        className="flex min-w-0 items-center gap-0.5"
        onKeyDown={moveFocus}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setFocused(null);
        }}
      >
        {faces.map((item) => (
          <Hint
            key={item.bot.id}
            label={item.bot.profile.name}
            side="bottom"
            instant
            // Its name is right over the strip.
            disabled={item.bot.id === chosen}
          >
            <StripFace
              item={item}
              chosen={item.bot.id === chosen}
              controls={controls}
              tabIndex={item.bot.id === stop ? 0 : -1}
              onFocus={() => setFocused(item.bot.id)}
              onClick={() => onChoose(item.bot.id)}
            />
          </Hint>
        ))}
      </div>
      {more && (
        <AllBots
          bots={bots}
          roster={roster}
          chosen={chosen}
          onChoose={onChoose}
          shown={shown}
          within={within}
          composer={composer}
        />
      )}
    </div>
  );
}

interface StripFaceProps extends ComponentProps<"button"> {
  readonly item: BotItem;
  readonly chosen: boolean;
  readonly controls: string;
}

/** One face of the strip. It opens no card: the bot's name and its conversation are what a press shows. */
function StripFace({ item, chosen, controls, ...props }: StripFaceProps) {
  const ctx = usePresentation();
  const { t } = useI18n();
  return (
    <button
      {...props}
      type="button"
      role="tab"
      aria-selected={chosen}
      aria-controls={controls}
      className={cn(
        "pressable relative inline-flex size-9 shrink-0 items-center justify-center rounded-lg focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--skin-ink)",
        !chosen && "hover:bg-(--skin-soft)",
        noDrag,
      )}
    >
      <span
        aria-hidden
        className={cn(
          "absolute size-6 rounded-pill bg-(--skin-soft) transition-[opacity,scale] duration-(--duration-slide) ease-slide",
          !chosen && "scale-50 opacity-0",
        )}
      />
      {/* Always the light face: it lies on a bot's color, which has no theme. */}
      <span
        className={cn(
          "light sticker relative inline-flex transition-[opacity,scale,translate] [--avatar-cutout:#fff] motion-reduce:transition-opacity",
          chosen
            ? "-translate-y-3 scale-60 opacity-0 duration-(--duration-slide) ease-slide motion-reduce:translate-y-0 motion-reduce:scale-100"
            : "duration-(--duration-pop) ease-pop",
        )}
      >
        <BotFace item={item} size={FACE} oneMark />
      </span>
      <span className="sr-only">
        {item.bot.profile.name}, {rosterLine(item, ctx).text}
        {item.unread && `, ${t("roster.unread")}`}
      </span>
    </button>
  );
}
