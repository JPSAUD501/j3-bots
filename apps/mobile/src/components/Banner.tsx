// SPDX-License-Identifier: AGPL-3.0-or-later
import { createContext, type ReactNode, use } from "react";
import { View } from "react-native";
import { PressScale } from "../press.tsx";
import { Text } from "../text.tsx";
import { Icon, type IconGlyph } from "./Icon.tsx";

const tones = {
  /** A state of the connection or of an update: nothing is wrong yet. */
  quiet: {
    box: "bg-muted",
    text: "text-muted-foreground",
    action: "text-foreground",
    icon: "accent-muted-foreground",
  },
  /** Something waits on the operator. */
  waiting: {
    box: "bg-waiting-surface",
    text: "text-waiting",
    action: "text-waiting",
    icon: "accent-waiting",
  },
  /** Something stopped. */
  blocked: {
    box: "bg-blocked-surface",
    text: "text-blocked",
    action: "text-blocked",
    icon: "accent-blocked",
  },
} as const;

type BannerTone = keyof typeof tones;

const Tone = createContext<BannerTone>("quiet");

/**
 * A state that holds until it changes, said where it applies, as on the web,
 * as opposed to a toast, which tells of something that just happened and
 * goes by itself. On the `edge` of what it is about (the top of the app, or
 * a screen under its header), a strip as wide as it, its line centred; or
 * `inset`, a block of the 16 dp radius inside the margins, as over the
 * composer, its line at the start in the text color. Its fill and words take
 * the tone; an icon may lead, and its actions (`BannerAction`) follow the
 * words. Screen readers hear its line once, as it comes and as it changes.
 */
export function Banner(props: {
  readonly tone?: BannerTone;
  readonly place?: "edge" | "inset";
  readonly icon?: IconGlyph;
  readonly actions?: ReactNode;
  readonly children: string;
}) {
  const tone = props.tone ?? "quiet";
  const look = tones[tone];
  const inset = props.place === "inset";
  return (
    <Tone value={tone}>
      <View
        className={`flex-row flex-wrap items-center gap-x-2 ${look.box} ${inset ? "gap-y-2 rounded-lg px-3 py-2" : "min-h-11 justify-center px-5 py-1.5"}`}
      >
        {/* The icon and the words wrap as one, so a long line never leaves its icon alone above it. */}
        <View className={`min-w-0 flex-row items-center gap-2 ${inset ? "flex-1" : "shrink"}`}>
          {props.icon !== undefined && <Icon icon={props.icon} color={look.icon} />}
          <Text
            accessibilityLiveRegion="polite"
            className={`shrink text-sm ${inset ? (tone === "quiet" ? "text-foreground" : look.text) : `text-center ${look.text}`}`}
          >
            {props.children}
          </Text>
        </View>
        {props.actions}
      </View>
    </Tone>
  );
}

/**
 * One of a banner's actions, as tall as a touch target: its words in the
 * tone's color, the text color on a quiet banner, where muted would read as
 * disabled.
 */
export function BannerAction(props: {
  readonly label: string;
  readonly onPress: () => void;
  readonly disabled?: boolean;
}) {
  const look = tones[use(Tone)];
  const disabled = props.disabled === true;
  return (
    <PressScale
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      onPress={disabled ? undefined : props.onPress}
      className={`min-h-11 justify-center rounded-pill px-3 active:bg-muted-strong ${disabled ? "opacity-50" : ""}`}
    >
      <Text className={`text-sm font-semibold ${look.action}`}>{props.label}</Text>
    </PressScale>
  );
}
