// SPDX-License-Identifier: AGPL-3.0-or-later
import type { DesktopBrowserWindow } from "@j3-bots/desktop-bridge";
import { useState } from "react";
import { useI18n } from "../../app/context";
import type { DesktopBrowserBridge } from "../../live/desktop";
import { After, PageBubble } from "./PageBubble";

// How to leave full screen, at the top of the screen for a moment as it
// begins, as Chrome says it: Esc for a page that went full screen, as a
// video's button does, and F11 for the window the person put in full screen
// on Windows and Linux. A Mac's window in full screen keeps its toolbar, and
// says nothing, as Chrome's does.

/** How long it shows, about as long as Chrome's does. */
const SHOWN_MS = 4_000;

export function FullScreenNotice({
  bridge,
  fullScreen,
  mac,
  inPage,
}: {
  readonly bridge: DesktopBrowserBridge;
  readonly fullScreen: DesktopBrowserWindow["fullScreen"];
  readonly mac: boolean;
  readonly inPage: boolean;
}) {
  const { parts } = useI18n();
  // What it says, from the moment full screen begins until it has been shown.
  const [said, setSaid] = useState<"Esc" | "F11" | null>(null);
  // Each change of full screen, which shows it for its time again.
  const [changes, setChanges] = useState(0);
  const [was, setWas] = useState(fullScreen);
  if (was !== fullScreen) {
    setWas(fullScreen);
    setChanges(changes + 1);
    // Not as a page leaves full screen for its window's, which said so as it began.
    setSaid(
      fullScreen === "page"
        ? "Esc"
        : fullScreen === "window" && was === "no" && !mac
          ? "F11"
          : null,
    );
  }
  // The key it named, while it fades out.
  const [key, setKey] = useState<"Esc" | "F11">("Esc");
  if (said !== null && said !== key) setKey(said);
  const sentence = parts<"desktopBrowser.fullScreen.exit", { readonly key: string }>(
    "desktopBrowser.fullScreen.exit",
    { key: { key } },
  );
  return (
    <>
      {said !== null && <After key={changes} ms={SHOWN_MS} then={() => setSaid(null)} />}
      <PageBubble
        bridge={bridge}
        bubble="fullScreen"
        open={said !== null}
        place={{ at: "top" }}
        inPage={inPage}
        role="status"
        label={sentence.map((part) => (typeof part === "string" ? part : part.key)).join("")}
        className="px-4 py-2.5"
      >
        {sentence.map((part) =>
          typeof part === "string" ? (
            part
          ) : (
            <kbd
              // Its one key, among the words.
              key="key"
              className="mx-1 rounded-md border border-border px-1.5 py-0.5 font-sans text-xs"
            >
              {part.key}
            </kbd>
          ),
        )}
      </PageBubble>
    </>
  );
}
