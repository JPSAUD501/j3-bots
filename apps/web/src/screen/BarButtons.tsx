// SPDX-License-Identifier: AGPL-3.0-or-later
import type { CSSProperties, ReactNode } from "react";
import { Icon, type IconGlyph } from "../components/ui/icon";
import { cn } from "../lib/cn";
import { useSeen } from "./arming";
import { EYE_AT } from "./BarBody";
import { AFTER_EYE_PX, noDrag } from "./barLook";

/** The side of a round button, the space between two, and that after the last, in px. */
const ROUND = 26;
const APART = 4;
const AFTER = 8;
/** From one round button to the next. */
export const STEP = ROUND + APART;

const FOCUS = "outline-(--bar-ink) focus-visible:outline-2 focus-visible:outline-offset-1";

/** One of the bar's round buttons, `comes` where it comes out only with the pointer or the keys. */
export interface BarButton {
  readonly key: string;
  readonly comes: boolean;
  readonly button: ReactNode;
}

/** How visible what is this far clear of something is, over `over` px. */
const shows = (clear: string, over: number): CSSProperties => ({
  opacity: `calc((${clear}) / ${over})`,
});

/**
 * The bar's round buttons, after what it says, those that come out before
 * those that stay. The shape's end carries the ones that stay, and the last of
 * all after the eye alone, which show as soon as it has them clear of the eye;
 * the others have their places, and it uncovers them. Each is one element for as long as it is there, also when it
 * goes from one kind to the other under a press.
 */
export function Buttons({
  out,
  alone,
  buttons,
}: {
  readonly out: boolean;
  /** There is nothing before them but the eye. */
  readonly alone: boolean;
  readonly buttons: ReadonlyArray<BarButton>;
}) {
  // They come up under a pointer that was on its way to something else.
  const seen = useSeen(String(out)) && out;
  const last = buttons.length - 1;
  const isCarried = ({ comes }: BarButton, at: number) => !comes || (alone && out && at === last);
  const carried = buttons.filter(isCarried).length;
  const shown = out ? buttons.length : carried;
  /** The room there is for them while the eye is all there is of the bar. */
  const room = alone && !out ? 2 * EYE_AT.alone - AFTER_EYE_PX : null;
  /** Up to where the shape's end leaves those that come out in sight. */
  const upTo = (room ?? shown * STEP + APART + AFTER) - AFTER - carried * STEP;
  return (
    // On the line of the eye, however many the words take. With none, as much as the eye has at the other end.
    <span
      className="relative mt-[7px] h-6.5 shrink-0 self-start"
      style={{ width: room === null ? shown * STEP + APART : room - AFTER }}
    >
      {buttons.map((each, at) => {
        const { key, comes, button } = each;
        const after = (last - at) * STEP;
        return (
          <span
            key={key}
            data-last={at === last || undefined}
            className={cn("absolute top-0", comes && !seen && "pointer-events-none")}
            style={
              isCarried(each, at)
                ? {
                    insetInlineEnd: after,
                    transform: "translateX(calc(var(--bar-end) * 1px))",
                    ...shows(`var(--bar-clear) - ${ROUND + after + AFTER}`, 10),
                  }
                : {
                    insetInlineStart: APART + at * STEP,
                    ...shows(`var(--bar-end) + ${upTo - (at + 1) * STEP + APART}`, 2 * APART),
                  }
            }
          >
            <span
              className={cn(
                "block transition-opacity duration-(--duration-state)",
                comes && !out && "opacity-0",
              )}
            >
              {button}
            </span>
          </span>
        );
      })}
    </span>
  );
}

/** A round button on the bar. The solid one is the one thing to press. */
export function Round({
  icon,
  label,
  title = label,
  solid = false,
  filled = false,
  ...button
}: {
  readonly icon: IconGlyph;
  readonly label: string;
  readonly title?: string;
  readonly solid?: boolean;
  /** The icon is a shape, not lines. */
  readonly filled?: boolean;
} & (
  | { readonly pressed?: boolean; readonly onClick: () => void }
  /** Submits this form. */
  | { readonly form: string }
)) {
  return (
    <button
      {...("form" in button
        ? { type: "submit" as const, form: button.form }
        : { type: "button" as const, "aria-pressed": button.pressed, onClick: button.onClick })}
      aria-label={label}
      title={title}
      className={cn(
        "pressable pressable-round flex size-6.5 shrink-0 items-center justify-center rounded-pill",
        FOCUS,
        noDrag,
        solid
          ? "bg-(--bar-ink) text-(--bar-fill)"
          : "hover:bg-(--bar-soft) aria-pressed:bg-(--bar-soft)",
      )}
    >
      <Icon
        icon={icon}
        size={filled ? "xs" : "sm"}
        {...(filled && { className: "fill-current" })}
      />
    </button>
  );
}

/** A button of the bar that says what it does. */
export function Worded({
  solid = false,
  title,
  disabled = false,
  onClick,
  children,
}: {
  readonly solid?: boolean;
  readonly title?: string;
  readonly disabled?: boolean;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-disabled={disabled || undefined}
      className={cn(
        "pressable flex h-7 max-w-full shrink-0 items-center gap-1.5 rounded-pill px-3 text-[13px] font-semibold whitespace-nowrap aria-disabled:cursor-default aria-disabled:opacity-50",
        FOCUS,
        noDrag,
        solid ? "bg-(--bar-ink) text-(--bar-fill)" : "bg-(--bar-soft)",
      )}
      onClick={() => {
        if (!disabled) onClick();
      }}
    >
      {children}
    </button>
  );
}
