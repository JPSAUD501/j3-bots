// SPDX-License-Identifier: AGPL-3.0-or-later
import { createFileRoute, notFound } from "@tanstack/react-router";
import { desktop } from "../live/desktop";
import { desktopScreen } from "../live/desktopScreen";
import { ScreenBarLive } from "../screen/ScreenBarLive";

/**
 * The bar of a bot on the person's screen (decision 0192): the page of the
 * desktop app's small window at the top of it. A browser has no such window,
 * and answers this path with "not found".
 */
export const Route = createFileRoute("/screen-bar")({
  beforeLoad: () => {
    if (desktop === null) throw notFound();
  },
  component: ScreenBarRoute,
});

function ScreenBarRoute() {
  return desktopScreen === null ? null : <ScreenBarLive app={desktopScreen} />;
}
