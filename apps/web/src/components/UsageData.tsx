// SPDX-License-Identifier: AGPL-3.0-or-later
import { Collapsible } from "@base-ui/react/collapsible";
import { Dialog } from "@base-ui/react/dialog";
import type { SettingsSaves } from "@j3-bots/client-runtime";
import { USAGE_DATA_DOCS, type UsageDataSwitch } from "@j3-bots/client-runtime/presentation";
import { sentEventLines } from "@j3-bots/client-runtime/wording";
import { useSaveFailed } from "@j3-bots/client-runtime/react";
import { ChevronRightIcon, ExternalLinkIcon } from "lucide-react";
import { useId, useState } from "react";
import { useI18n, usePresentation } from "../app/context";
import { useHeldWhileClosing } from "../lib/useHeldWhileClosing";
import type { ShellIntents } from "../shell/data";
import { SwitchRow } from "./SettingsSection";
import { Button } from "./ui/button";
import { dialogBackdrop, DialogHeader, panelDialog } from "./ui/dialog";
import { SkeletonRows } from "./ui/skeleton";
import { Icon } from "./ui/icon";
import { EmptyLine } from "./ui/empty";

// The server's switch for anonymous usage data, in the About
// page's privacy area: one sentence of what it is, where to read more, and
// the events the server sent, exactly as they left.

/** What was sent, as a read of it stands. */
export type SentRead =
  | { readonly _tag: "reading" }
  | { readonly _tag: "read"; readonly events: ReadonlyArray<string> }
  | { readonly _tag: "failed" };

/** The switch, as `view` has it, for a server that offers usage data. */
export function UsageDataRow({
  view,
  save,
  connected,
  intents,
}: {
  view: UsageDataSwitch;
  save: SettingsSaves["usage-data"];
  connected: boolean;
  intents: Pick<ShellIntents, "updateSettings" | "usageData">;
}) {
  const { t } = useI18n();
  const [sent, setSent] = useState<SentRead | null>(null);
  const failed = useSaveFailed(save);
  const readOnly = view.heldOff || !connected;
  const read = () => {
    setSent({ _tag: "reading" });
    void intents.usageData
      .sent()
      .then((events) => setSent(events === null ? { _tag: "failed" } : { _tag: "read", events }));
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-col gap-1">
        <SwitchRow
          label={t("usageData.switch")}
          hint={view.heldOff ? t("usageData.heldOff") : t("usageData.body")}
          checked={view.checked}
          readOnly={readOnly}
          onChange={(enabled) => {
            if (readOnly) return;
            intents.updateSettings({ section: "usage-data", changes: { enabled } });
          }}
        />
        <p role="status" className="text-xs text-blocked empty:sr-only">
          {failed && t("settings.saveFailed")}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <a
          href={USAGE_DATA_DOCS}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-0.5 text-xs underline underline-offset-2"
        >
          {t("usageData.learnMore")}
          <Icon icon={ExternalLinkIcon} size="xs" />
        </a>
        <Button size="sm" variant="ghost" onClick={read} disabled={!connected}>
          {t("usageData.seeSent")}
        </Button>
      </div>
      <SentDialog sent={sent} onRetry={read} onClose={() => setSent(null)} />
    </div>
  );
}

/** What "See what is sent" opens: the events the server sent, newest first. */
function SentDialog({
  sent,
  onRetry,
  onClose,
}: {
  sent: SentRead | null;
  onRetry: () => void;
  onClose: () => void;
}) {
  const titleId = useId();
  // What it showed stays while it closes.
  const { held, closed } = useHeldWhileClosing(sent);
  return (
    <Dialog.Root
      open={sent !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      onOpenChangeComplete={(open) => {
        if (!open) closed();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className={dialogBackdrop} />
        <Dialog.Popup
          aria-labelledby={titleId}
          className={panelDialog({ size: "xl", phone: "page" })}
        >
          <SentPanel
            titleId={titleId}
            sent={held?.value ?? null}
            onRetry={onRetry}
            onClose={onClose}
          />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** The dialog's content, which the gallery shows in a frame of its own. */
export function SentPanel({
  titleId,
  sent,
  onRetry,
  onClose,
}: {
  titleId: string;
  sent: SentRead | null;
  onRetry: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="flex h-full min-h-0 flex-col">
      <DialogHeader
        titleId={titleId}
        title={t("usageData.sent.title")}
        closeLabel={t("usageData.sent.close")}
        onClose={onClose}
      />
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-4">
        <p className="text-sm text-muted-foreground">{t("usageData.sent.description")}</p>
        <SentList sent={sent} onRetry={onRetry} />
      </div>
    </div>
  );
}

function SentList({ sent, onRetry }: { sent: SentRead | null; onRetry: () => void }) {
  const { t } = useI18n();
  switch (sent?._tag) {
    case undefined:
      return null;
    case "reading":
      return <SkeletonRows count={3} />;
    case "failed":
      return (
        <div className="flex flex-col items-start gap-2">
          <p role="alert" className="text-sm text-blocked">
            {t("usageData.sent.failed")}
          </p>
          <Button size="sm" onClick={onRetry}>
            {t("usageData.sent.retry")}
          </Button>
        </div>
      );
    case "read":
      return sent.events.length === 0 ? (
        <EmptyLine>{t("usageData.sent.empty")}</EmptyLine>
      ) : (
        <SentEvents events={sent.events} />
      );
  }
}

/** One line for each event, which opens to all of what was sent. */
function SentEvents({ events }: { events: ReadonlyArray<string> }) {
  const time = usePresentation();
  return (
    <ol className="-mx-2 flex flex-col">
      {sentEventLines(events, time).map((line) => (
        <li key={line.id}>
          <Collapsible.Root>
            <Collapsible.Trigger className="pressable pressable-row group flex min-h-9 w-full items-center gap-2 rounded-md px-2 py-1.5 text-start text-sm hover:bg-muted pointer-coarse:min-h-(--layout-touch-target)">
              <Icon
                icon={ChevronRightIcon}
                size="sm"
                className="text-muted-foreground transition-transform duration-(--duration-pop) ease-pop group-data-panel-open:rotate-90 motion-reduce:transition-none rtl:-scale-x-100"
              />
              <span className="min-w-0 flex-1">{line.title}</span>
              {line.time !== null && (
                <span className="shrink-0 text-xs text-muted-foreground">{line.time}</span>
              )}
            </Collapsible.Trigger>
            <Collapsible.Panel className="h-(--collapsible-panel-height) overflow-hidden transition-[height,opacity] duration-(--duration-slide) ease-slide data-ending-style:h-0 data-ending-style:opacity-0 data-starting-style:h-0 data-starting-style:opacity-0 motion-reduce:transition-opacity">
              <pre className="mx-2 mt-1 mb-2 rounded-lg bg-muted p-3 font-mono text-xs leading-5 whitespace-pre-wrap wrap-anywhere">
                {line.json}
              </pre>
            </Collapsible.Panel>
          </Collapsible.Root>
        </li>
      ))}
    </ol>
  );
}
