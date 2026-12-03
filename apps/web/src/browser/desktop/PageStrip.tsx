// SPDX-License-Identifier: AGPL-3.0-or-later
import { XIcon } from "lucide-react";
import type { ReactNode } from "react";
import { control } from "./controls";
import { Icon } from "../../components/ui/icon";

// A strip above the page, under the toolbar, about the page in front: what a
// site asks, the offer to save a login, a line about one. The page moves
// down for it and stays whole. Each is one row the width of the page: the
// icon and the words at the start, the answers at the end.

export function PageStrip({
  icon,
  label,
  children,
  actions,
  onDismiss,
  closeLabel,
  live = false,
  below,
}: {
  readonly icon: ReactNode;
  /** The strip's name, for assistive technology. */
  readonly label: string;
  /** What the strip says. */
  readonly children: ReactNode;
  /** The answers, the one most asked for last. */
  readonly actions?: ReactNode;
  /** Lets the strip be for now: Escape, and the close button when it has one. */
  readonly onDismiss: () => void;
  /** The close button's name; without one, the strip has no close button. */
  readonly closeLabel?: string;
  /** What it says is told as it comes, as a line about what just happened is. */
  readonly live?: boolean;
  /** More of the strip, under its row. */
  readonly below?: ReactNode;
}) {
  return (
    <section
      aria-label={label}
      className="shrink-0 border-b border-border bg-surface px-3 py-2 text-sm"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          onDismiss();
        }
      }}
    >
      <div className="flex min-h-9 items-center gap-2.5">
        <span
          aria-hidden
          className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-foreground"
        >
          {icon}
        </span>
        <p role={live ? "status" : undefined} className="min-w-0 flex-1 leading-snug break-words">
          {children}
        </p>
        {actions !== undefined && (
          <div className="flex shrink-0 items-center gap-1.5">{actions}</div>
        )}
        {closeLabel !== undefined && (
          <button
            type="button"
            className={control}
            aria-label={closeLabel}
            title={closeLabel}
            onClick={onDismiss}
          >
            <Icon icon={XIcon} />
          </button>
        )}
      </div>
      {below}
    </section>
  );
}
