// SPDX-License-Identifier: AGPL-3.0-or-later
import { Dialog } from "@base-ui/react/dialog";
import { useProfileEdits } from "@j3-bots/client-runtime/react";
import { SettingsIcon } from "lucide-react";
import { type ReactNode, useEffect, useId } from "react";
import { useI18n } from "../app/context";
import { deferred } from "../lib/deferred";
import { useTabletUp } from "../lib/useTabletUp";
import type { ShellIntents } from "../shell/data";
import { shellShortcuts } from "../shell/shortcuts";
import { holdOwnCss } from "../themes/look";
import type { SettingsButtonProps } from "./SettingsDialog";
import { UpdatePromptEntryButton } from "./UpdatePrompt";
import { WhatsNewButton } from "./WhatsNew";
import { Button } from "./ui/button";
import { Hint } from "./ui/tooltip";
import { cn } from "../lib/cn";
import { dialogBackdrop, DialogPortal, panelDialog } from "./ui/dialog";
import { rosterEntry } from "./rosterEntry";
import { dialogBackdrop, screenDialog } from "./ui/dialog";
import { Icon } from "./ui/icon";

/**
 * Settings' pages are not part of the app's first load: their code is fetched
 * once the app is up (`preloadWhenIdle` in the shell), or when Settings opens.
 */
export const settingsPanel = deferred(() =>
  import("./SettingsDialog").then((settings) => settings.SettingsPanel),
);

// The profile form's unsaved edits are held outside the dialog: Settings
// closed for the operator, as when a notification opens a conversation,
// keeps them; closing it themselves discards them.

/**
 * Opens Settings at the list of its pages, reading the settings and devices
 * again, for what another device changed.
 */
export function openSettings(
  intents: Pick<
    ShellIntents,
    "showSettingsPage" | "refreshSettings" | "refreshDevices" | "serverUpdate" | "setSettingsOpen"
  >,
) {
  intents.showSettingsPage(null);
  intents.refreshSettings();
  intents.refreshDevices();
  intents.serverUpdate?.refresh();
  intents.setSettingsOpen(true);
}

/**
 * The roster's footer: the way back to the update prompt, What's new while it
 * has something unseen, the way into the browser, and Settings, which opens
 * everything that is not about one bot at the list of its pages. Settings shows without a theme's own CSS,
 * so no theme can hide or disguise the way to another one; ⌘, or Ctrl+, opens
 * it besides this button, which a theme's CSS could hide. On the rail it is
 * the browser's globe and Settings' icon alone, and the other two wait in the
 * whole roster; each stays where it is as the roster folds and unfolds, so
 * what it opened stays open.
 */
export function SettingsButton({
  data,
  intents,
  compact = false,
  browser,
}: SettingsButtonProps & {
  readonly compact?: boolean;
  /** The way into the browser, just above Settings (`BrowserEntry`). */
  readonly browser?: ReactNode;
}) {
  const { t } = useI18n();
  const titleId = useId();
  const profile = useProfileEdits(data.settingsSaves.profile);
  const updateEntry = intents.updatePrompt?.entry ?? null;
  const wide = useTabletUp();
  const { settings: shortcut } = shellShortcuts();
  const open = data.settingsOpen;
  useEffect(() => {
    holdOwnCss(open);
    return () => holdOwnCss(false);
  }, [open]);
  return (
    <div className={cn("flex flex-col border-t border-border p-2", compact && "items-center")}>
      <div className={compact ? "hidden" : "contents"}>
        {updateEntry !== null && intents.updatePrompt !== undefined && (
          <UpdatePromptEntryButton entry={updateEntry} onOpen={intents.updatePrompt.reopen} />
        )}
        <WhatsNewButton whatsNew={intents.whatsNew} place="footer" />
      </div>
      {browser}
      <Dialog.Root
        open={open}
        onOpenChange={(opening) => {
          if (opening) {
            openSettings(intents);
            return;
          }
          profile.discard();
          // The operator has seen how the update this device followed ended.
          intents.serverUpdate?.dismissEnded();
          intents.setSettingsOpen(false);
        }}
      >
        {compact ? (
          <Hint label={t("settings.title")} shortcut={shortcut.label}>
            <Dialog.Trigger
              aria-keyshortcuts={shortcut.aria}
              aria-label={t("settings.title")}
              render={<Button variant="ghost-muted" size="icon" />}
            >
              <Icon icon={SettingsIcon} />
            </Dialog.Trigger>
          </Hint>
        ) : (
          <Dialog.Trigger
            aria-keyshortcuts={shortcut.aria}
            render={<Button variant="ghost-muted" className={rosterEntry} />}
          >
            <Icon icon={SettingsIcon} />
            {t("settings.title")}
          </Dialog.Trigger>
        )}
        <DialogPortal>
          <Dialog.Backdrop className={dialogBackdrop} />
          <Dialog.Popup
            aria-labelledby={titleId}
            className={panelDialog({ size: "xl", phone: "page", fill: true })}
          >
            <settingsPanel.Component
              data={data}
              intents={intents}
              profile={profile}
              titleId={titleId}
              wide={wide}
            />
          </Dialog.Popup>
        </DialogPortal>
      </Dialog.Root>
    </div>
  );
}
