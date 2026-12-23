// SPDX-License-Identifier: AGPL-3.0-or-later
import { createFileRoute, notFound } from "@tanstack/react-router";
import { desktop } from "../live/desktop";
import { desktopScreen } from "../live/desktopScreen";
import { ScreenMarksLive } from "../screen/ScreenMarksLive";

/**
 * What a bot draws over the person's screen (decision 0192): the page of the
 * desktop app's window that covers it and lets every click through. A
 * browser has no such window, and answers this path with "not found".
 */
export const Route = createFileRoute("/screen-marks")({
  beforeLoad: () => {
    if (desktop === null) throw notFound();
  },
  component: ScreenMarksRoute,
});

function ScreenMarksRoute() {
  return desktopScreen === null ? null : <ScreenMarksLive app={desktopScreen} />;
}
