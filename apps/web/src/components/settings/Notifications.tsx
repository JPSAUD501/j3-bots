// SPDX-License-Identifier: AGPL-3.0-or-later
import type { NotificationSettingsChange } from "@j3-bots/contracts";
import type { KeyWith } from "@j3-bots/i18n";
import { useI18n } from "../../app/context";
import {
  type NotificationAccess,
  requestNotificationAccess,
  useNotificationAccess,
} from "../../preferences/notifications";
import { Section } from "../SettingsSection";
import { Button } from "../ui/button";
import { SkeletonRows } from "../ui/skeleton";
import type { SettingsProps } from "./props";
import { OfflineLine, SettingSwitch, useSaveProblem } from "./rows";

/**
 * Whether J3 Bots notifies the operator and how much a notification says,
 * which hold for every device, and what stops a browser from showing them.
 */
export function NotificationsPage({ data, intents }: SettingsProps) {
  const { settings, connected } = data;
  const save = data.settingsSaves.notifications;
  const enabledProblem = useSaveProblem(save, "enabled");
  const previewsProblem = useSaveProblem(save, "previews");
  if (settings === null) {
    return (
      <Section>
        <SkeletonRows />
      </Section>
    );
  }
  // Only the switch that changed: another device may have changed the other one.
  const change = (changes: NotificationSettingsChange) =>
    intents.updateSettings({ section: "notifications", changes });
  const { enabled, previews } = settings.notifications;
  return (
    <Section>
      <OfflineLine connected={connected} />
      <SettingSwitch
        setting="notifications"
        checked={enabled}
        readOnly={!connected}
        problem={enabledProblem}
        onChange={(on) => change({ enabled: on })}
      >
        {enabled && <BrowserLine />}
      </SettingSwitch>
      <SettingSwitch
        setting="notificationText"
        checked={previews}
        readOnly={!connected}
        problem={previewsProblem}
        onChange={(on) => change({ previews: on })}
      />
    </Section>
  );
}

/** Why a browser shows none, in words. */
const browserLine: Record<Exclude<NotificationAccess, "granted">, KeyWith> = {
  default: "settings.notifications.browser.default",
  denied: "settings.notifications.browser.denied",
  unsupported: "settings.notifications.browser.unsupported",
  "home-screen": "settings.notifications.browser.homeScreen",
  insecure: "settings.notifications.browser.insecure",
};

/**
 * What stops this browser from showing notifications, and the button that
 * asks for its permission, which it asks for only when pressed. Nothing where
 * they show: the desktop app always may, and what the system itself silences
 * no page can know.
 */
function BrowserLine() {
  const { t } = useI18n();
  const access = useNotificationAccess();
  if (access === "granted") return null;
  return (
    <div className="flex flex-col items-start gap-1.5">
      <p className="text-xs text-muted-foreground">{t(browserLine[access])}</p>
      {access === "default" && (
        <Button size="sm" onClick={() => void requestNotificationAccess()}>
          {t("settings.notifications.allow")}
        </Button>
      )}
    </div>
  );
}
