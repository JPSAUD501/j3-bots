// SPDX-License-Identifier: AGPL-3.0-or-later
import { Tooltip } from "@base-ui/react/tooltip";
import { type ReactElement, useState } from "react";
import { Kbd } from "./kbd";

/** Before a hint shows under a resting pointer, in ms: long enough not to flicker past. */
const HINT_DELAY = 300;

/**
 * A short hint by `children`, as the pointer rests on it or keyboard focus
 * reaches it: what an icon alone does not say, with its shortcut. It names
 * nothing for assistive technology, so `children` carries its own name. It is
 * no layer of its own: Escape hides it and goes on to what it was meant for,
 * such as closing the details.
 */
export function Hint({
  label,
  shortcut,
  side = "inline-end",
  instant = false,
  disabled = false,
  children,
}: {
  readonly label: string;
  /** As shown on screen, such as `Ctrl+B`. */
  readonly shortcut?: string | undefined;
  readonly side?: "top" | "right" | "bottom" | "left" | "inline-end" | "inline-start";
  /**
   * It shows as soon as the pointer is there, as a face's name does along a
   * rail, where the pointer moves from one to the next to find someone.
   */
  readonly instant?: boolean;
  /** It says nothing now, as where what it would say already shows. */
  readonly disabled?: boolean;
  /** The element the hint is about, which takes the trigger's props. */
  readonly children: ReactElement;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Tooltip.Root
      open={open}
      disabled={disabled}
      onOpenChange={(next, change) => {
        if (!next && change.reason === "escape-key") {
          // Closed here, so the key is neither prevented nor stopped.
          change.cancel();
          change.allowPropagation();
        }
        setOpen(next);
      }}
    >
      <Tooltip.Trigger delay={instant ? 0 : HINT_DELAY} render={children} />
      <Tooltip.Portal>
        <Tooltip.Positioner side={side} sideOffset={8} className="z-50">
          <Tooltip.Popup className="flex origin-(--transform-origin) items-center gap-2 rounded-md border border-border bg-surface px-2 py-1 text-xs text-foreground shadow-overlay transition-[opacity,scale] duration-(--duration-fast) ease-out data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:opacity-0 motion-reduce:data-starting-style:scale-100">
            {label}
            {shortcut !== undefined && <Kbd>{shortcut}</Kbd>}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
