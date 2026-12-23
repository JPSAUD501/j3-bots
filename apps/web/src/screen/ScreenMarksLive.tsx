// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ScreenMarks as ScreenMarksState } from "@j3-bots/desktop-bridge/screen";
import { useEffect, useState } from "react";
import type { DesktopScreen } from "../live/desktopScreen";
import { useSeeThroughPage } from "./page";
import { ScreenMarks } from "./ScreenMarks";
// This page reads nothing of it, and index.html loads it already: the one
// window that did not import it would split the chunk they all start from
// ("Shared code stays shared", docs/operations/performance.md).
import "../app/context";

/** The page of the window over the person's screen: it draws what the app says, and nothing else. */
export function ScreenMarksLive({ app }: { readonly app: DesktopScreen }) {
  useSeeThroughPage();
  const [shown, setShown] = useState<ScreenMarksState | null>(null);
  useEffect(() => app.onMarks(setShown), [app]);
  // A note is placed once, by the size of its words: these are in their own letters by then.
  const [lettered, setLettered] = useState(false);
  useEffect(() => {
    const { fontFamily } = getComputedStyle(document.body);
    void document.fonts
      .load(`500 18px ${fontFamily}`)
      .catch(() => [])
      .then(() => setLettered(true));
  }, []);
  return shown === null || !lettered ? null : (
    <ScreenMarks key={shown.bot.id} {...shown} onNotes={app.notes} />
  );
}
