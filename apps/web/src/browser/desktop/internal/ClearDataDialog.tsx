// SPDX-License-Identifier: AGPL-3.0-or-later
import { Dialog } from "@base-ui/react/dialog";
import type { DesktopBrowserCommand } from "@j3-bots/desktop-bridge";
import type { KeyWith } from "@j3-bots/i18n";
import { useId, useState } from "react";
import { useI18n } from "../../../app/context";
import { Button } from "../../../components/ui/button";
import { Checkbox } from "../../../components/ui/checkbox";
import { alertPanel, dialogBackdrop, dialogTitle } from "../../../components/ui/dialog";
import { cn } from "../../../lib/cn";
import { lineField } from "../../../components/ui/field";

// What the browser forgets of the person's browsing: the visits and the
// downloads list of a span of time, and the pages' cached files. The
// downloaded files stay, as in Chrome. The sign-ins stay, since the bots
// browse with them too; the dialog says where they are listed instead.

const HOUR = 60 * 60 * 1000;

/** The spans of time the history can be cleared for, the last of them all of it. */
const SPANS: ReadonlyArray<{ readonly key: KeyWith; readonly ms: number | null }> = [
  { key: "desktopBrowser.library.clear.hour", ms: HOUR },
  { key: "desktopBrowser.library.clear.day", ms: 24 * HOUR },
  { key: "desktopBrowser.library.clear.week", ms: 7 * 24 * HOUR },
  { key: "desktopBrowser.library.clear.month", ms: 28 * 24 * HOUR },
  { key: "desktopBrowser.library.clear.all", ms: null },
];

export function ClearDataDialog({
  open,
  onClose,
  command,
  onSignIns,
}: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly command: (command: DesktopBrowserCommand) => void;
  /** Opens where the sign-ins are listed. */
  readonly onSignIns?: (() => void) | undefined;
}) {
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className={cn(dialogBackdrop, "transition-none")} />
        <Dialog.Popup className={cn(alertPanel("md"), "transition-none")}>
          {open && <Form command={command} onClose={onClose} onSignIns={onSignIns} />}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Form({
  command,
  onClose,
  onSignIns,
}: {
  readonly command: (command: DesktopBrowserCommand) => void;
  readonly onClose: () => void;
  readonly onSignIns?: (() => void) | undefined;
}) {
  const { t } = useI18n();
  const spanId = useId();
  const [span, setSpan] = useState(SPANS.length - 1);
  const [history, setHistory] = useState(true);
  const [downloads, setDownloads] = useState(true);
  const [cache, setCache] = useState(true);
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        const ms = SPANS[span]?.ms ?? null;
        command({
          _tag: "clearData",
          since: ms === null ? null : Date.now() - ms,
          history,
          downloads,
          cache,
        });
        onClose();
      }}
    >
      <Dialog.Title className={dialogTitle}>{t("desktopBrowser.library.clear")}</Dialog.Title>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={spanId} className="text-xs text-muted-foreground">
          {t("desktopBrowser.library.clear.span")}
        </label>
        <select
          id={spanId}
          className={lineField}
          value={span}
          onChange={(event) => setSpan(Number(event.currentTarget.value))}
        >
          {SPANS.map((each, index) => (
            <option key={each.key} value={index}>
              {t(each.key)}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-col gap-3">
        <label className="flex items-start gap-3 text-sm">
          <span className="pt-0.5">
            <Checkbox checked={history} onCheckedChange={setHistory} />
          </span>
          <span className="flex flex-col">
            {t("desktopBrowser.library.clear.history")}
            <span className="text-xs text-muted-foreground">
              {t("desktopBrowser.library.clear.historyHint")}
            </span>
          </span>
        </label>
        <label className="flex items-start gap-3 text-sm">
          <span className="pt-0.5">
            <Checkbox checked={downloads} onCheckedChange={setDownloads} />
          </span>
          <span className="flex flex-col">
            {t("desktopBrowser.library.clear.downloads")}
            <span className="text-xs text-muted-foreground">
              {t("desktopBrowser.library.clear.downloadsHint")}
            </span>
          </span>
        </label>
        <label className="flex items-start gap-3 text-sm">
          <span className="pt-0.5">
            <Checkbox checked={cache} onCheckedChange={setCache} />
          </span>
          <span className="flex flex-col">
            {t("desktopBrowser.library.clear.cache")}
            <span className="text-xs text-muted-foreground">
              {t("desktopBrowser.library.clear.cacheHint")}
            </span>
          </span>
        </label>
      </div>
      <p className="text-xs text-muted-foreground">
        {t("desktopBrowser.library.clear.signIns")}
        {onSignIns !== undefined && (
          <>
            {" "}
            <button
              type="button"
              className="font-medium text-foreground underline underline-offset-2"
              onClick={() => {
                onClose();
                onSignIns();
              }}
            >
              {t("desktopBrowser.menu.signIns")}
            </button>
          </>
        )}
      </p>
      <div className="flex justify-end gap-2">
        <Dialog.Close render={<Button type="button" />}>
          {t("desktopBrowser.library.cancel")}
        </Dialog.Close>
        <Button type="submit" variant="destructive" disabled={!history && !downloads && !cache}>
          {t("desktopBrowser.library.clear.confirm")}
        </Button>
      </div>
    </form>
  );
}
