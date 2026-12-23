// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ScreenBar } from "@j3-bots/desktop-bridge/screen";

/**
 * Whether what the bar's page shows is a question or a step about a part of
 * the screen, which stands beside it.
 */
export const standsBeside = ({ phase }: ScreenBar): boolean =>
  "about" in phase && phase.about !== null;
