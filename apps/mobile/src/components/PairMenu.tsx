// SPDX-License-Identifier: AGPL-3.0-or-later
import { pairTitle } from "@j3-bots/client-runtime/wording";
import type { PairBotIds } from "@j3-bots/contracts";
import { useState } from "react";
import { usePresentation } from "../presentation.tsx";
import { usePairMenu } from "../screens/pairMenu.ts";
import { Menu, type MenuAnchor } from "./Menu.tsx";

/** A pair whose row the operator long-pressed, and where that row is. */
export interface PressedPair {
  readonly botIds: PairBotIds;
  readonly anchor: MenuAnchor;
}

/**
 * A pair's menu, over the row the operator long-pressed. It keeps showing the
 * last pair pressed while it closes.
 */
export function PairMenu({
  pressed,
  onClose,
}: {
  readonly pressed: PressedPair | null;
  readonly onClose: () => void;
}) {
  const ctx = usePresentation();
  const [shown, setShown] = useState(pressed?.botIds ?? null);
  if (pressed !== null && pressed.botIds !== shown) setShown(pressed.botIds);
  const entries = usePairMenu(shown);
  return (
    <Menu
      anchor={pressed?.anchor ?? null}
      onClose={onClose}
      label={shown === null ? "" : ctx.i18n.t("roster.menu", { name: pairTitle(shown, ctx) })}
      entries={entries}
      edge="start"
    />
  );
}
