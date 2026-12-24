// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserViewHandle, MiniAppClient } from "@j3-bots/client-runtime";
import { frozenOf, viewLiveness } from "@j3-bots/client-runtime/presentation";
import { useOpenParked } from "@j3-bots/client-runtime/react/openParked";
import { useReadable } from "@j3-bots/client-runtime/react/readable";
import { pausedWords } from "@j3-bots/client-runtime/wording";
import { type BrowserHelpEntry, browserViewArea } from "@j3-bots/contracts";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useI18n } from "../app/context";
import { BrowserSurface } from "../browser/BrowserSurface";
import { type Size, viewQuality, viewSize } from "../browser/input";
import { linkHint } from "../browser/useTabView";
import { Button } from "../components/ui/button";

/** How long the stage's size stays put before the page is laid out at it. */
const RESIZE_SETTLE = 500;

/**
 * The tab of a step the bot waits on in its browser, filling the page, with
 * the card's own answers under it: what the person does over the picture
 * goes to the page. Once the card closes, here or anywhere, the page says
 * the step is over.
 */
export function MiniAppBrowser({
  client,
  entry,
  onAnswer,
  submitting,
}: {
  readonly client: MiniAppClient;
  readonly entry: BrowserHelpEntry;
  readonly onAnswer: (outcome: "done" | "declined") => void;
  readonly submitting: boolean;
}) {
  const { t } = useI18n();
  const stage = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<Size | null>(null);
  // Read for each socket, so the next asks for the stage as it is then.
  const latestBox = useRef<Size | null>(null);
  const [view, setView] = useState<BrowserViewHandle | null>(null);
  const measured = box !== null;

  useEffect(() => {
    const element = stage.current;
    if (element === null) return;
    const observer = new ResizeObserver(([observed]) => {
      if (observed === undefined) return;
      const { width, height } = observed.contentRect;
      latestBox.current = { width, height };
      setBox({ width, height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!measured) return;
    const opened = client.openBrowserView({
      entryId: entry.id,
      ref: entry.tab,
      size: () => ({
        ...viewSize(latestBox.current ?? { width: 360, height: 640 }, window.devicePixelRatio),
        quality: viewQuality(linkHint()),
      }),
    });
    setView(opened);
    return () => {
      opened.close();
      setView(null);
    };
  }, [client, entry.id, entry.tab, measured]);

  // Once the stage stops changing size, the page is laid out at it.
  useEffect(() => {
    if (view === null || box === null) return;
    const settled = window.setTimeout(
      () =>
        view.area(
          browserViewArea({
            width: box.width,
            height: box.height,
            scale: window.devicePixelRatio,
            touch: window.matchMedia("(pointer: coarse)").matches,
          }),
        ),
      RESIZE_SETTLE,
    );
    return () => window.clearTimeout(settled);
  }, [view, box]);

  return (
    <main className="flex h-dvh flex-col bg-background">
      <p className="px-4 pt-3 pb-2 text-sm text-muted-foreground">{entry.note}</p>
      <div ref={stage} className="relative min-h-0 flex-1 bg-muted">
        {view !== null && box !== null && (
          <Stage view={view} entry={entry} box={box} label={t("browser.viewer.touchIsUsing")} />
        )}
      </div>
      <div className="flex justify-end gap-2 px-4 py-3">
        <Button
          type="button"
          size="sm"
          aria-disabled={submitting}
          onClick={() => {
            if (!submitting) onAnswer("declined");
          }}
        >
          {t("browserHelp.cantDoIt")}
        </Button>
        <Button
          type="button"
          variant="primary"
          size="sm"
          aria-disabled={submitting}
          onClick={() => {
            if (!submitting) onAnswer("done");
          }}
        >
          {t("browserHelp.done")}
        </Button>
      </div>
    </main>
  );
}

function Stage({
  view,
  entry,
  box,
  label,
}: {
  readonly view: BrowserViewHandle;
  readonly entry: BrowserHelpEntry;
  readonly box: Size;
  readonly label: string;
}) {
  const i18n = useI18n();
  const { t } = i18n;
  const state = useReadable(view.state);
  const openParked = useOpenParked({ tab: entry.tab, where: state.where, view, state });
  // The socket says when it lost its way: this device's own connection is not asked for here.
  const frozen = frozenOf({ where: state.where, online: true, status: viewLiveness(state) });
  switch (state.status._tag) {
    // The card closed, here or anywhere, or the tab did.
    case "gone":
      return <Note text={t("miniApp.browser.closed")} />;
    case "failed":
      return <Note text={t("browser.failed")} />;
    case "replaced":
      return <Note text={t("browser.replaced")} />;
    case "setup-needed":
      return <Note text={t("browser.setupNeeded")} />;
    case "connecting":
    case "live":
    case "reconnecting":
    case "paused": {
      if (frozen._tag === "opening") return <Note text={t("browser.connecting")} />;
      if (frozen._tag === "parked") {
        const { title, body, action } = pausedWords(frozen, null, i18n);
        return (
          <Note text={body} title={title}>
            {action !== null && (
              <Button type="button" onClick={openParked}>
                {action}
              </Button>
            )}
          </Note>
        );
      }
      return (
        <BrowserSurface
          view={view}
          tab={entry.tab}
          address={entry.site}
          viewport={state.viewport}
          box={box}
          usable={state.status._tag === "live"}
          send={view.send}
          holding={state.control?.controller === "you"}
          onIt={[]}
          pointers={false}
          label={t("browser.page", { site: entry.site || t("browser.panel.newTab") })}
          description={label}
          // Telegram's Back leaves the page.
          onLeave={() => {}}
        />
      );
    }
  }
}

/** Why the stage shows no page, in its middle, with what the person can do about it. */
function Note({
  title,
  text,
  children,
}: {
  readonly title?: string;
  readonly text: string;
  readonly children?: ReactNode;
}) {
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center">
      <div role="status" className="flex max-w-80 flex-col gap-1">
        {title !== undefined && <p className="text-base font-medium">{title}</p>}
        <p className="text-sm text-muted-foreground">{text}</p>
      </div>
      {children}
    </div>
  );
}
