// SPDX-License-Identifier: AGPL-3.0-or-later
import type { CardStatus } from "@j3-bots/client-runtime/wording";
import { type AvatarMark, avatarMarks } from "@j3-bots/design-tokens";
import { StarIcon } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { useI18n } from "../../app/context";
import { cn } from "../../lib/cn";

/** The status dot's color for each of a bot's states, as its card names them. */
const STATUS_DOT: Record<CardStatus, string> = {
  working: "bg-success",
  waiting: "bg-waiting",
  free: "bg-muted-foreground/50",
  paused: "bg-blocked",
  stuck: "bg-blocked",
};

/** A mark at the avatar's lower `corner`, ringed in what the avatar sits on (`--avatar-cutout`). */
const placed = (mark: AvatarMark, corner: "start" | "end"): CSSProperties => {
  const edge = mark.inset - mark.disc / 2;
  return {
    width: mark.disc,
    height: mark.disc,
    bottom: edge,
    ...(corner === "start" ? { insetInlineStart: edge } : { insetInlineEnd: edge }),
    boxShadow: `0 0 0 ${mark.band}px var(--avatar-cutout, var(--background))`,
  };
};

/**
 * The marks an avatar carries, each in a lower corner of its own
 * (`avatarMarks`), so both read at every size: the primary bot's star, an
 * `accent` disc at the end corner, which marks a role, never a state; and
 * the status dot at the start corner, where a face stands for a bot without
 * the line of what it does. Assistive technology hears "Primary bot" with the
 * bot's name, unless `labelled` says the text beside it says so already; the
 * status is in the words of what holds the avatar.
 */
export function AvatarMarks({
  size,
  primary = false,
  status = null,
  labelled = false,
  children,
}: {
  /** The avatar's size in px: the marks are drawn in proportion. */
  readonly size: number;
  readonly primary?: boolean;
  readonly status?: CardStatus | null;
  readonly labelled?: boolean;
  readonly children: ReactNode;
}) {
  const { t } = useI18n();
  const marks = avatarMarks(size);
  // Drawn the same way with no mark, so the avatar is not made again as a dot comes or goes.
  return (
    <span className="relative inline-flex shrink-0">
      {children}
      {status !== null && (
        <span
          aria-hidden
          className={cn("absolute rounded-pill", STATUS_DOT[status])}
          style={placed(marks.status, "start")}
        />
      )}
      {primary && (
        <span
          className="absolute flex items-center justify-center rounded-pill bg-accent text-accent-foreground"
          style={placed(marks.primary, "end")}
        >
          <StarIcon
            aria-hidden
            fill="currentColor"
            strokeWidth={0}
            style={{ width: marks.primary.disc * 0.62, height: marks.primary.disc * 0.62 }}
          />
          {!labelled && <span className="sr-only">{t("roster.primary")}</span>}
        </span>
      )}
    </span>
  );
}
