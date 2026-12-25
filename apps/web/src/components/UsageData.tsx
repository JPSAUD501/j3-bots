// SPDX-License-Identifier: AGPL-3.0-or-later
import { Dialog } from "@base-ui/react/dialog";
import type { SettingsSaves } from "@j3-bots/client-runtime";
import { USAGE_DATA_DOCS, type UsageDataSwitch } from "@j3-bots/client-runtime/presentation";
import { sentEventLines } from "@j3-bots/client-runtime/wording";
import { ExternalLinkIcon } from "lucide-react";
import { useId, useState } from "react";
import { useI18n, usePresentation } from "../app/context";
import { useHeldWhileClosing } from "../lib/useHeldWhileClosing";
import type { ShellIntents } from "../shell/data";
import { FoldedText } from "./FoldedText";
import { SettingSwitch, useSaveProblem } from "./settings/rows";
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
  const problem = useSaveProblem(save);
  const read = () => {
    setSent({ _tag: "reading" });
    void intents.usageData
      .sent()
      .then((events) => setSent(events === null ? { _tag: "failed" } : { _tag: "read", events }));
  };
  return (
    <div className="flex flex-col gap-2">
      <SettingSwitch
        setting="usageData"
        hint={view.heldOff ? t("usageData.heldOff") : undefined}
        checked={view.checked}
        readOnly={view.heldOff || !connected}
        problem={problem}
        onChange={(enabled) =>
          intents.updateSettings({ section: "usage-data", changes: { enabled } })
        }
      />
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
          <FoldedText title={line.title} note={line.time} text={line.json} />
        </li>
      ))}
    </ol>
  );
}
