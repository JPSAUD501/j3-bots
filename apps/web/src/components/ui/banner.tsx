// SPDX-License-Identifier: AGPL-3.0-or-later
import { type ComponentProps, createContext, type ReactNode, use } from "react";
import { cn } from "../../lib/cn";
import { Button } from "./button";
import { Icon, type IconGlyph } from "./icon";

const tones = {
  /** A state of the connection or of an update: nothing is wrong yet. */
  quiet: { box: "bg-muted text-muted-foreground", action: "text-foreground" },
  /** Something waits on the operator. */
  waiting: { box: "bg-waiting-surface text-waiting", action: "text-waiting" },
  /** Something stopped. */
  blocked: { box: "bg-blocked-surface text-blocked", action: "text-blocked" },
} as const;

type BannerTone = keyof typeof tones;

const Tone = createContext<BannerTone>("quiet");

const strip = "shrink-0 justify-center text-center text-xs";

const places = {
  edge: `${strip} min-h-9 px-4 py-1.5`,
  // The window's top row while it shows: its controls share it, and it is as tall as they are.
  window: `${strip} window-row min-h-[max(--spacing(9),var(--controls-height))] window-px-4 pt-[calc(var(--inset-top)+--spacing(1.5))] pb-1.5`,
  inset: "rounded-lg px-3 py-2 text-sm",
} as const;

/**
 * A state that holds until it changes, said where it applies, as opposed to
 * a toast, which tells of something that just happened and goes by itself.
 * On the `edge` of what it is about (a pane, under its bar), a strip as wide
 * as it, its line centred in `xs` type; at the top of the `window`, the same
 * strip, sharing its row with the window's controls and taking the device's
 * top inset; `inset`, a block of the 12 px radius inside the margins, as over
 * the composer, its line at the start in `sm` type. Its fill and words take the tone; an icon
 * may lead, and its actions, small and in the tone's color (`BannerAction`;
 * the text color on a quiet banner, where muted would read as disabled),
 * follow the words. What it says is the caller's to announce, since some lines change
 * every second.
 */
export function Banner({
  tone = "quiet",
  place = "edge",
  icon,
  actions,
  children,
}: {
  readonly tone?: BannerTone;
  readonly place?: "window" | "edge" | "inset";
  readonly icon?: IconGlyph;
  readonly actions?: ReactNode;
  readonly children: ReactNode;
}) {
  const inset = place === "inset";
  return (
    <Tone value={tone}>
      <div
        className={cn(
          "flex flex-wrap items-center gap-x-2 gap-y-1",
          places[place],
          tones[tone].box,
        )}
      >
        {/* The icon and the words wrap as one, so a long line never leaves its icon alone above it. */}
        <span className={cn("flex min-w-0 items-center gap-2", inset && "flex-1")}>
          {icon !== undefined && <Icon icon={icon} size={inset ? "md" : "sm"} />}
          {/* A quiet block's words are the text color, like the composer's under it; a strip's stay quiet. */}
          <span
            className={cn("min-w-0 text-pretty", inset && tone === "quiet" && "text-foreground")}
          >
            {children}
          </span>
        </span>
        {actions}
      </div>
    </Tone>
  );
}

/** One of a banner's actions: small, in its tone's color. */
export function BannerAction(props: Omit<ComponentProps<typeof Button>, "variant" | "size">) {
  return (
    <Button
      {...props}
      variant="ghost"
      size="sm"
      className={cn(
        "h-7 px-2.5 text-xs font-semibold hover:bg-foreground/5",
        tones[use(Tone)].action,
      )}
    />
  );
}
