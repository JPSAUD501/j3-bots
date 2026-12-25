// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ReactNode } from "react";
import { Icon, type IconGlyph } from "../components/ui/icon";
import { cn } from "../lib/cn";
import { noDrag } from "./skin";

const FOCUS = "outline-(--skin-ink) focus-visible:outline-2 focus-visible:outline-offset-1";

/** A round button on the bot's color. The solid one is the one thing to press. */
export function Round({
  icon,
  label,
  title = label,
  shortcut,
  solid = false,
  filled = false,
  ...button
}: {
  readonly icon: IconGlyph;
  readonly label: string;
  readonly title?: string;
  /** The key that does the same, as `aria-keyshortcuts` has it. */
  readonly shortcut?: string;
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
      aria-keyshortcuts={shortcut}
      className={cn(
        "pressable pressable-round flex size-6.5 shrink-0 items-center justify-center rounded-pill",
        FOCUS,
        noDrag,
        solid
          ? "bg-(--skin-ink) text-(--skin-fill)"
          : "hover:bg-(--skin-soft) aria-pressed:bg-(--skin-soft)",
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

/** A button on the bot's color that says what it does. */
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
        solid ? "bg-(--skin-ink) text-(--skin-fill)" : "bg-(--skin-soft)",
      )}
      onClick={() => {
        if (!disabled) onClick();
      }}
    >
      {children}
    </button>
  );
}
