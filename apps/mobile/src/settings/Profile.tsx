// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SettingsSaves } from "@j3-bots/client-runtime";
import {
  useJ3Client,
  useNameField,
  useReadable,
  useSaveFailed,
  useSettings,
} from "@j3-bots/client-runtime/react";
import { timeZoneHint } from "@j3-bots/client-runtime/wording";
import type { NotificationSettingsChange, Settings } from "@j3-bots/contracts";
import { useNavigation } from "@react-navigation/native";
import { View } from "react-native";
import { Problem, Quiet, Section, SkeletonRows, TextField } from "../components/form.tsx";
import { useI18n } from "../i18n.ts";
import type { Navigation } from "../navigation.tsx";
import { usePresentation } from "../presentation.tsx";
import { Button } from "../ui.tsx";
import { SettingAnchor } from "./found.tsx";
import { OpenRow, SettingSwitch } from "./rows.tsx";
import { useChangeSetting } from "./save.ts";
import { zoneLabel } from "./SettingList.tsx";
import { LanguageSection } from "./ThisPhone.tsx";

/** What bots call the operator, the clock they follow, this phone's language, and suggested replies. */
export function GeneralSection({ connected }: { readonly connected: boolean }) {
  const { t } = useI18n();
  const client = useJ3Client();
  const settings = useSettings();
  const save: SettingsSaves["harnesses"] = useReadable(client.settingsSaves.harnesses);
  const failed = useSaveFailed(save, "suggestReplies");
  const change = useChangeSetting();
  const value = settings._tag === "ready" ? settings.value : null;
  return (
    <>
      <Section>
        {!connected && <Quiet>{t("settings.save.offline")}</Quiet>}
        {value === null ? <SkeletonRows /> : <You settings={value} connected={connected} />}
      </Section>
      <LanguageSection />
      {value !== null && value.suggestReplies !== null && (
        <Section>
          <SettingSwitch
            setting="suggestReplies"
            value={value.suggestReplies}
            readOnly={!connected}
            failed={failed}
            onChange={(suggestReplies) =>
              change({ section: "harnesses", changes: { suggestReplies } })
            }
          />
        </Section>
      )}
    </>
  );
}

const NAME_LENGTH = 200;

/** The name, saved as the operator leaves its field, and the time zone, picked from the list of them. */
function You({
  settings,
  connected,
}: {
  readonly settings: Settings;
  readonly connected: boolean;
}) {
  const ctx = usePresentation();
  const { t } = ctx.i18n;
  const client = useJ3Client();
  const navigation = useNavigation<Navigation>();
  const save: SettingsSaves["profile"] = useReadable(client.settingsSaves.profile);
  const zoneFailed = useSaveFailed(save, "timeZone");
  const change = useChangeSetting();
  const name = useNameField({
    saved: settings.operatorName ?? "",
    save,
    onSave: (changes) => change({ section: "profile", changes }),
  });
  return (
    <View className="gap-4">
      <SettingAnchor setting="name">
        <TextField
          label={t("settings.name")}
          value={name.text}
          maxLength={NAME_LENGTH}
          placeholder={t("settings.name.placeholder")}
          readOnly={!connected}
          autoCapitalize="words"
          error={name.refused ? t("settings.saveFailed") : null}
          onChange={name.type}
          onBlur={name.leave}
          onSubmit={name.commit}
        />
      </SettingAnchor>
      <SettingAnchor setting="timeZone">
        <View className="gap-1">
          <OpenRow
            label={t("settings.timeZone")}
            value={zoneLabel(settings.timeZone)}
            disabled={!connected}
            onPress={() => navigation.push("settingList", { setting: "timeZone" })}
          />
          <Quiet>{timeZoneHint(settings.timeZone, ctx)}</Quiet>
          <Problem>{zoneFailed ? t("settings.saveFailed") : null}</Problem>
        </View>
      </SettingAnchor>
    </View>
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
  const send = useChangeSetting();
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
    send({ section: "notifications", changes });
  };
  return (
    <Section>
      <SettingSwitch
        setting="notifications"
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
          <SettingSwitch
            setting="notificationText"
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
