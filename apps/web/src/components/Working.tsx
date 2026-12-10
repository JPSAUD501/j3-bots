// SPDX-License-Identifier: AGPL-3.0-or-later
import { cn } from "../lib/cn";

/**
 * Three dots that pulse in turn: something is under way and will take a
 * moment. `small` sits beside a line of small text, as a bot's work does.
 */
export function Working({ small = false }: { readonly small?: boolean }) {
  return (
    <span aria-hidden className={cn("flex shrink-0 items-center", small ? "gap-0.75" : "gap-1.5")}>
      {[0, 1, 2].map((dot) => (
        <span
          key={dot}
          className={cn(
            "animate-[dot-pulse_1.2s_ease-in-out_infinite] rounded-pill bg-muted-foreground motion-reduce:animate-none",
            small ? "size-1" : "size-1.5",
          )}
          style={{ animationDelay: `${dot * 160}ms` }}
        />
      ))}
    </span>
  );
}
