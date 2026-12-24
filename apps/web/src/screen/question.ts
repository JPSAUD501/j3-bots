// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ScreenBar } from "@j3-bots/desktop-bridge/screen";
import { deferred } from "../lib/deferred";

/**
 * Whether what the bar's page shows is a question or a step about a part of
 * the screen, which stands beside it.
 */
export const standsBeside = ({ phase }: ScreenBar): boolean =>
  "about" in phase && phase.about !== null;

/** Such a question, whose look is that of the bot's notes: loaded once the bar is up (`ScreenBarLive.tsx`). */
export const questionBeside = deferred(() =>
  import("./QuestionBeside").then((module) => module.QuestionBeside),
);
