// SPDX-License-Identifier: AGPL-3.0-or-later
import type { I18n } from "@j3-bots/i18n";
import { ArrowLeft, ArrowRight } from "lucide-react-native";
import type { MenuEntry } from "./Menu.tsx";

/**
 * Where a tile of the Pinned strip moves from its menu: one place left or
 * right, each null at the strip's end. Absent where the server does not
 * order the strip.
 */
export interface PinMoves {
  readonly left: (() => void) | null;
  readonly right: (() => void) | null;
}

/** A tile's Move left and Move right, as its menu lists them. */
export const moveEntries = (moves: PinMoves | undefined, t: I18n["t"]): ReadonlyArray<MenuEntry> =>
  moves === undefined
    ? []
    : [
        ...(moves.left === null
          ? []
          : [{ label: t("roster.moveLeft"), icon: ArrowLeft, onPress: moves.left }]),
        ...(moves.right === null
          ? []
          : [{ label: t("roster.moveRight"), icon: ArrowRight, onPress: moves.right }]),
      ];
