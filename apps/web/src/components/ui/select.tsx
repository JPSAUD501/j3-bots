// SPDX-License-Identifier: AGPL-3.0-or-later
import { ChevronDownIcon } from "lucide-react";
import type { ComponentProps } from "react";
import { cn } from "../../lib/cn";
import { selectField } from "./field";
import { Icon } from "./icon";

/**
 * A choice from a list, drawn as a one-line field: the same fill, height and
 * inset as a text field beside it, with a chevron of its own at the end in
 * place of each browser's. `className` sizes the field, as `max-w-xs`.
 */
export function Select({ className, ...props }: ComponentProps<"select">) {
  return (
    <span className={cn("relative flex w-full", className)}>
      <select {...props} className={selectField} />
      <Icon
        icon={ChevronDownIcon}
        className="pointer-events-none absolute end-3 top-1/2 -translate-y-1/2 text-muted-foreground"
      />
    </span>
  );
}
