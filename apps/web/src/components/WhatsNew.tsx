// SPDX-License-Identifier: AGPL-3.0-or-later
import { Dialog } from "@base-ui/react/dialog";
import { releaseName, type WhatsNewView } from "@j3-bots/client-runtime";
import { SparklesIcon } from "lucide-react";
import { type ReactElement, useEffect, useId, useState } from "react";
import { useI18n } from "../app/context";
import { deferred } from "../lib/deferred";
import { Section, SwitchRow } from "./SettingsSection";
import { Button } from "./ui/button";
import { dialogBackdrop, DialogHeader, panelDialog } from "./ui/dialog";
import { rosterEntry } from "./rosterEntry";
import { Icon } from "./ui/icon";

// "What's new" (decision 0124): the page of each release's notes, newest
// first. It opens by itself once, the first time the app shows its roster
// after the server updated to a release with notes, unless the operator
// turned that off; it never opens over the first run, which has no roster,
// or over the update prompt. In the roster's footer, beside Settings, a quiet
// "New in 0.18" stays until it is opened, and Settings' About page always
// opens it, with the choice of whether it opens by itself.

/** What's new as the shell shows it, opening it, which drops the mark, and its one choice. */
export interface WhatsNewIntents {
  readonly view: WhatsNewView;
  /** The person opened it. */
  readonly open: () => void;
  /** It opened by itself after an update, which is not the person using it. */
  readonly openedItself: () => void;
  readonly setOpenAfterUpdate: (on: boolean) => void;
}

/** The notes themselves, which most sessions never open: not part of the app's first load. */
const notesPage = deferred(() =>
  import("./ReleaseNotesPage").then((page) => page.ReleaseNotesPage),
);
const ReleaseNotesPage = notesPage.Component;

/** The page, in front of the app, over everything but the update prompt. */
function WhatsNewDialog({
  whatsNew,
  open,
  onOpenChange,
  trigger,
}: {
  readonly whatsNew: WhatsNewIntents;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly trigger?: ReactElement;
}) {
  const { t } = useI18n();
  const titleId = useId();
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (next) whatsNew.open();
        onOpenChange(next);
      }}
    >
      {trigger}
      <Dialog.Portal>
        <Dialog.Backdrop className={dialogBackdrop} />
        <Dialog.Popup
          aria-labelledby={titleId}
          className={panelDialog({ size: "xl", phone: "page", fill: true })}
        >
          <DialogHeader
            titleId={titleId}
            title={t("whatsNew.title")}
            closeLabel={t("whatsNew.close")}
          />
          <ReleaseNotesPage view={whatsNew.view} onOpenAfterUpdate={whatsNew.setOpenAfterUpdate} />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/**
 * What's new's way in: `footer`, the roster's row, which shows only while
 * there is something new and stays while the page is open; `about`, the row
 * on Settings' About page, always there.
 */
export function WhatsNewButton({
  whatsNew,
  place,
}: {
  readonly whatsNew: WhatsNewIntents;
  readonly place: "footer" | "about";
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const { versions, mark } = whatsNew.view;
  if (versions.length === 0 || (place === "footer" && mark === null && !open)) return null;
  return (
    <WhatsNewDialog
      whatsNew={whatsNew}
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Dialog.Trigger
          render={
            place === "footer" ? (
              <Button variant="ghost-muted" className={rosterEntry} />
            ) : (
              <Button variant="secondary" size="sm" className="self-start" />
            )
          }
        >
          <Icon icon={SparklesIcon} size="sm" />
          {place === "footer" && mark !== null ? (
            // After an update, a quiet line in the footer says so, and opens What's new.
            <>
              <span className="min-w-0 truncate">
                {t("whatsNew.updated", { version: releaseName(mark) })}
              </span>
              <span aria-hidden className="ms-auto size-1.5 shrink-0 rounded-full bg-accent" />
            </>
          ) : (
            t(place === "footer" ? "whatsNew.title" : "whatsNew.see")
          )}
          {place === "about" && mark !== null && (
            <span className="ms-auto flex items-center gap-1.5 text-xs font-medium text-accent">
              <span aria-hidden className="size-1.5 rounded-full bg-accent" />
              {t("whatsNew.mark", { version: releaseName(mark) })}
            </span>
          )}
        </Dialog.Trigger>
      }
    />
  );
}

/**
 * The page opening by itself once after an update, while nothing else is in
 * front: `waiting` holds it while the update prompt is up. Its code is
 * fetched ahead once there is something to open, so it opens whole.
 */
export function WhatsNewAfterUpdate({
  whatsNew,
  waiting,
}: {
  readonly whatsNew: WhatsNewIntents;
  readonly waiting: boolean;
}) {
  const [open, setOpen] = useState(false);
  const { opensItself } = whatsNew.view;
  const markOpened = whatsNew.openedItself;
  useEffect(() => {
    if (!opensItself || waiting) return;
    let current = true;
    // Opened once its code is here, so the page never shows empty first.
    notesPage.preload().then(
      () => {
        if (!current) return;
        setOpen(true);
        markOpened();
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [opensItself, waiting, markOpened]);
  return <WhatsNewDialog whatsNew={whatsNew} open={open} onOpenChange={setOpen} />;
}

/** What's new on Settings' About page, while the server has anything to show, and whether it opens by itself. */
export function WhatsNewSection({ whatsNew }: { readonly whatsNew: WhatsNewIntents }) {
  const { t } = useI18n();
  if (whatsNew.view.versions.length === 0) return null;
  return (
    <Section title={t("whatsNew.title")}>
      <p className="text-xs text-muted-foreground">{t("whatsNew.description")}</p>
      <WhatsNewButton whatsNew={whatsNew} place="about" />
      <SwitchRow
        label={t("whatsNew.openAfterUpdate")}
        hint={t("whatsNew.openAfterUpdateHint")}
        checked={whatsNew.view.openAfterUpdate}
        readOnly={false}
        onChange={whatsNew.setOpenAfterUpdate}
      />
    </Section>
  );
}
