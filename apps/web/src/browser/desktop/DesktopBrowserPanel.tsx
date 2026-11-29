// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserTabRef } from "@j3-bots/contracts";
import { CONTROLS_ROW } from "@j3-bots/desktop-bridge";
import { type Ref, type RefObject, useEffect, useImperativeHandle, useRef, useState } from "react";
import { useI18n } from "../../app/context";
import type { DesktopBrowserBridge } from "../../live/desktop";
import type { BrowserViewerHandle } from "../BrowserViewer";
import { useBrowser } from "../context";
import { DesktopBrowser } from "./DesktopBrowser";
import type { SecretsAccess } from "../../components/secrets/parts";
import { useBrowserLogins } from "./logins";
import { useBarPresence } from "./presence/bar";
import { frontOf, useDesktopBrowser } from "./state";
import { useUnderControls } from "../../live/windowControls";

/** The longest the panel waits for a still of its page before it slides away all the same. */
const STILL_WAIT_MS = 300;

/**
 * The desktop app's own browser beside the conversation: the tab `target`
 * names in front, or whichever was, or a new tab when it holds none, as a
 * browser's new window opens with one. Over the conversation, in a window too
 * narrow for both, it leads back to it. As it closes, its page becomes a
 * still first, which slides away with the panel: the page itself is the
 * app's view, which cannot move with it.
 */
export function DesktopBrowserPanel({
  bridge,
  target,
  over,
  onClose,
  onSignIns,
  headingRef,
  headingId,
  held,
  secrets,
  ref,
}: {
  readonly bridge: DesktopBrowserBridge;
  readonly target: BrowserTabRef | "front";
  /** It lies over the conversation rather than beside it. */
  readonly over: boolean;
  readonly onClose: () => void;
  readonly onSignIns?: (() => void) | undefined;
  readonly headingRef: RefObject<HTMLHeadingElement | null>;
  readonly headingId: string;
  /** The panel is being resized: the page is shown as a still until it settles. */
  readonly held: boolean;
  /** The person's secrets, which keep the logins the browser saves and fills for them. */
  readonly secrets: Pick<SecretsAccess, "view"> & {
    readonly intents: Pick<
      SecretsAccess["intents"],
      "matchOffer" | "saveFromTab" | "accountsForTab" | "fillTab"
    >;
  };
  readonly ref?: Ref<BrowserViewerHandle>;
}) {
  const { t } = useI18n();
  const presence = useBarPresence();
  const { source } = useBrowser();
  const state = useDesktopBrowser(bridge);
  const [closing, setClosing] = useState(false);
  const stopWaiting = useRef<(() => void) | null>(null);
  const logins = useBrowserLogins(secrets);
  // Beside the conversation or over it, it has the window's end: its tab strip lies under the controls.
  useUnderControls(CONTROLS_ROW.browserStrip);
  useEffect(() => {
    // A tab named from the conversation comes in front beside it, wherever it was.
    if (target !== "front") bridge.command({ _tag: "show", tab: target, place: "panel" });
    else bridge.command({ _tag: "openFirstTab", place: "panel" });
  }, [bridge, target]);
  useEffect(() => () => stopWaiting.current?.(), []);

  /**
   * Puts the page away as a still, then goes on with `next`, which closes the
   * panel. A later ask to close takes the place of one still waiting.
   */
  const close = (next: () => void) => {
    stopWaiting.current?.();
    const front = state === null ? null : frontOf(state, "panel");
    // A page already drawn as a still, as while the panel is resized, slides away as it is.
    const waits =
      front !== null &&
      front.url !== "" &&
      front.failed === null &&
      !held &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!waits) {
      next();
      return;
    }
    setClosing(true);
    const stop = () => {
      stopStills();
      clearTimeout(timer);
      if (stopWaiting.current === stop) stopWaiting.current = null;
    };
    const finish = (drawn: boolean) => {
      if (stopWaiting.current !== stop) return;
      stop();
      // No still in time: the page leaves the window now, rather than stay while the panel slides.
      if (!drawn) bridge.place({ bounds: null, covered: false, tab: null });
      next();
    };
    const stopStills = bridge.onStill((sent) => {
      if (sent.tab !== front.ref) return;
      // Drawn before it slides: the page shows the same picture, already decoded.
      const image = new Image();
      image.src = sent.image;
      void image.decode().then(
        () => finish(true),
        () => finish(false),
      );
    });
    const timer = setTimeout(() => finish(false), STILL_WAIT_MS);
    stopWaiting.current = stop;
  };
  // Nothing to hand back: what the person does on a tab here is theirs at once.
  useImperativeHandle(ref, () => ({ requestClose: (next) => close(next ?? onClose) }));
  return (
    <div className="flex h-full min-h-0 w-full flex-col">
      <h2 ref={headingRef} id={headingId} tabIndex={-1} className="sr-only">
        {t("browser.open")}
      </h2>
      <DesktopBrowser
        bridge={bridge}
        bookmarks={source.bookmarks}
        place="panel"
        held={held || closing}
        presence={presence}
        logins={logins}
        onClose={over ? undefined : () => close(onClose)}
        onToConversation={over ? () => close(onClose) : undefined}
        onSignIns={onSignIns}
      />
    </div>
  );
}
