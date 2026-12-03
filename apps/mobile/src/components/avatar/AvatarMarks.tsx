// SPDX-License-Identifier: AGPL-3.0-or-later
import type { CardStatus } from "@j3-bots/client-runtime/wording";
import { type AvatarMark, avatarMarks } from "@j3-bots/design-tokens";
import { Star } from "lucide-react-native";
import type { ReactNode } from "react";
import { View } from "react-native";
import { useColor } from "../../theme.ts";
import type { AvatarGround } from "./BotAvatar.tsx";

const groundFill = {
  background: "bg-background",
  surface: "bg-surface",
  muted: "bg-muted",
} as const satisfies Record<AvatarGround, string>;

/** The status dot's color for each of a bot's states, as its card names them. */
const STATUS_DOT: Record<CardStatus, string> = {
  working: "bg-success",
  waiting: "bg-waiting",
  free: "bg-muted-foreground/50",
  paused: "bg-blocked",
  stuck: "bg-blocked",
};

/**
 * One mark at the avatar's lower `corner`: a disc in `fill`, cut out of the
 * body by a band of what the avatar sits on, the way a state's light is.
 */
function Mark({
  mark,
  corner,
  ground,
  fill,
  children,
}: {
  readonly mark: AvatarMark;
  readonly corner: "start" | "end";
  readonly ground: AvatarGround;
  readonly fill: string;
  readonly children?: ReactNode;
}) {
  const outer = mark.disc + 2 * mark.band;
  const edge = mark.inset - outer / 2;
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      className={`absolute items-center justify-center rounded-pill ${groundFill[ground]}`}
      style={{
        width: outer,
        height: outer,
        bottom: edge,
        ...(corner === "start" ? { start: edge } : { end: edge }),
      }}
    >
      <View
        className={`items-center justify-center rounded-pill ${fill}`}
        style={{ width: mark.disc, height: mark.disc }}
      >
        {children}
      </View>
    </View>
  );
}

/**
 * The marks an avatar carries, each in a lower corner of its own
 * (`avatarMarks`), so both read at every size: the primary bot's star on an
 * `accent` disc at the end corner, the chrome's own sign for a role, never a
 * state; and the status dot at the start corner, where a face stands for a
 * bot without the line of what it does. The antenna stays the status light
 * everywhere else. Screen readers hear both in the label of what holds the
 * avatar.
 */
export function AvatarMarks({
  size,
  primary = false,
  status = null,
  ground = "background",
  children,
}: {
  /** The avatar's size, in px. */
  readonly size: number;
  readonly primary?: boolean;
  readonly status?: CardStatus | null;
  readonly ground?: AvatarGround | undefined;
  /** The avatar. */
  readonly children: ReactNode;
}) {
  const marks = avatarMarks(size);
  const starInk = useColor("accent-accent-foreground");
  // Drawn the same way with no mark, so the avatar is not made again as a dot comes or goes.
  return (
    <View style={{ width: size, height: size }}>
      {children}
      {status !== null && (
        <Mark mark={marks.status} corner="start" ground={ground} fill={STATUS_DOT[status]} />
      )}
      {primary && (
        <Mark mark={marks.primary} corner="end" ground={ground} fill="bg-accent">
          <Star
            size={Math.round(marks.primary.disc * 0.62)}
            color={starInk}
            fill={starInk}
            strokeWidth={0}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          />
        </Mark>
      )}
    </View>
  );
}
