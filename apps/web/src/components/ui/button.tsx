// SPDX-License-Identifier: AGPL-3.0-or-later
import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "../../lib/cn";
import type { DataAttributes } from "../../lib/dataAttributes";
import { touchTarget } from "../../lib/touchTarget";
import { useMotionProfile } from "./motionProfile";

const buttonVariants = cva(
  [
    "inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-pill border font-semibold text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0",
    touchTarget,
  ],
  {
    defaultVariants: { variant: "secondary", size: "default", press: "spring" },
    variants: {
      /** A press springs back on `pop`, or, in the browser, darkens as Chrome's ink does. */
      press: { spring: "pressable", ink: "ink" },
      variant: {
        /** The one action a card or dialog exists for. */
        primary: "border-foreground bg-foreground text-background hover:bg-foreground/85",
        /** Every other action: quiet and filled. */
        secondary: "border-transparent bg-muted text-foreground hover:bg-muted-strong",
        /** Only where an action needs a boundary, such as one that sits among filled fields. */
        outline: "border-input bg-surface text-foreground hover:bg-muted",
        ghost: "border-transparent text-foreground hover:bg-muted",
        "ghost-muted":
          "border-transparent text-muted-foreground hover:bg-muted hover:text-foreground",
        destructive: "border-blocked bg-blocked text-background hover:bg-blocked/85",
        "destructive-outline":
          "border-input bg-surface text-blocked hover:border-blocked/40 hover:bg-blocked-surface",
      },
      size: {
        default: "h-9 px-4",
        sm: "h-8 px-3 text-xs",
        icon: "pressable-round size-9",
        "icon-sm": "pressable-round size-8",
        "icon-pill": "pressable-round size-9",
      },
    },
  },
);

type ButtonProps = useRender.ComponentProps<"button"> &
  Omit<VariantProps<typeof buttonVariants>, "press">;

export function Button({ className, variant, size, render, ...props }: ButtonProps) {
  const press = useMotionProfile() === "browser" ? "ink" : "spring";
  const own: ComponentProps<"button"> & DataAttributes = {
    className: cn(buttonVariants({ variant, size, press }), className),
    type: render ? undefined : "button",
    "data-slot": "button",
  };
  return useRender({
    defaultTagName: "button",
    render,
    props: mergeProps<"button">(own, props),
  });
}
