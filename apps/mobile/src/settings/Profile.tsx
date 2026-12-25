// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SettingsSaves } from "@j3-bots/client-runtime";
import {
  useJ3Client,
  useProfileEdits,
  useProfileForm,
  useReadable,
  useSaveFailed,
  useSettings,
} from "@j3-bots/client-runtime/react";
import { deviceZoneOffer, timeZoneHint } from "@j3-bots/client-runtime/wording";
import type { NotificationSettingsChange, Settings } from "@j3-bots/contracts";
import { View } from "react-native";
import { Text } from "../text.tsx";
import {
  Problem,
  Quiet,
  Section,
  SkeletonRows,
  SwitchRow,
  TextField,
} from "../components/form.tsx";
import { useI18n } from "../i18n.ts";
import { phoneTimeZone } from "../platform/timeZone.ts";
import { usePresentation } from "../presentation.tsx";
import { Button } from "../ui.tsx";

/** What bots call the operator, and the time zone routines and times follow. */
export function YouSection(props: { readonly connected: boolean }) {
  const settings = useSettings();
  return (
    <Section>
      {settings._tag !== "ready" ? (
        <SkeletonRows />
      ) : (
        <YouForm settings={settings.value} connected={props.connected} />
      )}
    </Section>
  );
}

/**
 * Saving needs the server: offline, Save says why it is unavailable. A save
 * sends only the fields the operator changed. While the form's save is under
 * way the form shows what it sends and takes no edit. A field the operator
 * left alone shows the saved value as it arrives; one they changed keeps
 * their edit until the form saves it. The zone is typed as the system names
 * it, in any case, and checked once the operator leaves the field or saves;
 * this phone's own is one press away.
 */
function YouForm(props: { readonly settings: Settings; readonly connected: boolean }) {
  const ctx = usePresentation();
  const { t } = ctx.i18n;
  const client = useJ3Client();
  const save: SettingsSaves["profile"] = useReadable(client.settingsSaves.profile);
  const { settings, connected } = props;
  const profile = useProfileEdits(save);
  const form = useProfileForm({ settings, save, profile, connected });
  const phoneZone = deviceZoneOffer(phoneTimeZone(), ctx);
  return (
    <View className="gap-4">
      <TextField
        label={t("settings.name")}
        value={form.name}
        maxLength={200}
        placeholder={t("settings.name.placeholder")}
        readOnly={form.saving}
        autoCapitalize="words"
        onChange={form.editName}
      />
      <View className="gap-2">
        <TextField
          label={t("settings.timeZone")}
          value={form.zone}
          readOnly={form.saving}
          autoCapitalize="none"
          hint={timeZoneHint(form.zone, ctx)}
          error={form.zoneUnknown ? t("settings.timeZone.invalid") : null}
          onChange={form.editZone}
          onBlur={form.checkZone}
        />
        {phoneZone !== null && phoneZone.zone !== form.zone && (
          <View className="items-start">
            <Button
              label={t("settings.timeZone.usePhone", { zone: phoneZone.name })}
              disabled={form.saving}
              onPress={() => form.editZone(phoneZone.zone)}
            />
          </View>
        )}
      </View>
      <View className="flex-row flex-wrap items-center gap-3">
        <Button
          variant="primary"
          label={t("settings.save")}
          disabled={!form.canSave}
          onPress={() =>
            form.submit((changes) => void client.updateSettings({ section: "profile", changes }))
          }
        />
        {form.status === "saved" && (
          <Text accessibilityLiveRegion="polite" className="text-sm text-muted-foreground">
            {t("settings.saved")}
          </Text>
        )}
        <Problem>{form.status === "failed" ? t("settings.saveFailed") : null}</Problem>
      </View>
      {!connected && <Quiet>{t("settings.save.offline")}</Quiet>}
    </View>
  );
}

/**
 * Whether the harnesses guess the operator's next message. Saves at once; a
 * server that predates the setting shows nothing.
 */
export function SuggestedReplies({ connected }: { readonly connected: boolean }) {
  const { t } = useI18n();
  const client = useJ3Client();
  const settings = useSettings();
  const save: SettingsSaves["harnesses"] = useReadable(client.settingsSaves.harnesses);
  const failed = useSaveFailed(save, "suggestReplies");
  const on = settings._tag === "ready" ? settings.value.suggestReplies : null;
  if (on === null) return null;
  return (
    <Section>
      <SwitchRow
        label={t("settings.suggestReplies")}
        hint={t("settings.suggestReplies.hint")}
        value={on}
        readOnly={!connected}
        onChange={(suggestReplies) => {
          if (!connected) return;
          void client.updateSettings({ section: "harnesses", changes: { suggestReplies } });
        }}
      />
      <Problem>{failed ? t("settings.saveFailed") : null}</Problem>
    </Section>
  );
}

/** Whether this phone stays connected, which brings it notifications, and the way to its page. */
export interface ThisPhone {
  readonly linked: boolean;
  readonly open: () => void;
}

/**
 * Whether J3 Bots notifies the operator and how much a notification says,
 * which hold for every device. A switch shows its new state at once, and as
 * it was with the reason if it was not saved; offline it takes no change.
 */
export function NotificationsSection(props: {
  readonly connected: boolean;
  /** This phone's connection, which brings it notifications. Absent in a build without one. */
  readonly thisPhone?: ThisPhone | undefined;
}) {
  const { t } = useI18n();
  const client = useJ3Client();
  const settings = useSettings();
  const save: SettingsSaves["notifications"] = useReadable(client.settingsSaves.notifications);
  const failed = useSaveFailed(save);
  if (settings._tag !== "ready") {
    return (
      <Section>
        <SkeletonRows />
      </Section>
    );
  }
  const shown = settings.value.notifications;
  const readOnly = !props.connected;
  // Only the switch that changed: another device may have changed the other one.
  const change = (changes: NotificationSettingsChange) => {
    if (readOnly) return;
    void client.updateSettings({ section: "notifications", changes });
  };
  return (
    <Section>
      <SwitchRow
        label={t("settings.notifications.enabled")}
        hint={t("settings.notifications.enabled.hint")}
        value={shown.enabled}
        readOnly={readOnly}
        onChange={(enabled) => change({ enabled })}
      />
      {shown.enabled && (
        <>
          {props.thisPhone !== undefined && (
            <View className="items-start gap-1.5">
              <Quiet>
                {t(
                  props.thisPhone.linked
                    ? "settings.notifications.phone.linked"
                    : "settings.notifications.phone.unlinked",
                )}
              </Quiet>
              <Button
                label={t("settings.notifications.openPhone")}
                onPress={props.thisPhone.open}
              />
            </View>
          )}
          <SwitchRow
            label={t("settings.notifications.previews")}
            hint={t("settings.notifications.previews.hint")}
            value={shown.previews}
            readOnly={readOnly}
            onChange={(previews) => change({ previews })}
          />
        </>
      )}
      <Problem>{failed ? t("settings.saveFailed") : null}</Problem>
      {!props.connected && <Quiet>{t("settings.save.offline")}</Quiet>}
    </Section>
  );
}
