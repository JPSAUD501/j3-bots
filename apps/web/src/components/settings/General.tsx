// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ProfileChanges } from "@j3-bots/client-runtime";
import { useNameField } from "@j3-bots/client-runtime/react";
import { deviceZoneOffer, timeZoneHint } from "@j3-bots/client-runtime/wording";
import { LANGUAGES, type Settings, TimeZone } from "@j3-bots/contracts";
import { LANGUAGE_NAMES } from "@j3-bots/i18n";
import * as Schema from "effect/Schema";
import { useI18n, usePresentation } from "../../app/context";
import { systemTimeZone } from "../../lib/timeZone";
import { type LanguageChoice, setLanguage, usePreferences } from "../../preferences/preferences";
import { Section } from "../SettingsSection";
import { Button } from "../ui/button";
import { lineField } from "../ui/field";
import { SkeletonRows } from "../ui/skeleton";
import type { SettingsProps } from "./props";
import {
  OfflineLine,
  type SettingOption,
  SettingRow,
  SettingSelect,
  SettingSwitch,
  useSaveProblem,
} from "./rows";

const NAME_LENGTH = 200;

const isTimeZone = Schema.is(TimeZone);

const timeZones = (current: string): ReadonlyArray<string> => {
  const known = Intl.supportedValuesOf("timeZone");
  return known.includes(current) ? known : [current, ...known];
};

/** What bots call the operator, the clock they follow, this device's language, and suggested replies. */
export function GeneralPage({ data, intents }: SettingsProps) {
  const { settings, settingsSaves, connected } = data;
  const suggestProblem = useSaveProblem(settingsSaves.harnesses, "suggestReplies");
  return (
    <Section>
      <OfflineLine connected={connected} />
      {settings === null ? (
        <SkeletonRows />
      ) : (
        <Profile
          settings={settings}
          save={settingsSaves.profile}
          connected={connected}
          onSave={(changes) => intents.updateSettings({ section: "profile", changes })}
        />
      )}
      <Language />
      {settings !== null && settings.suggestReplies !== null && (
        <SettingSwitch
          setting="suggestReplies"
          checked={settings.suggestReplies}
          readOnly={!connected}
          problem={suggestProblem}
          onChange={(suggestReplies) =>
            intents.updateSettings({ section: "harnesses", changes: { suggestReplies } })
          }
        />
      )}
    </Section>
  );
}

interface ProfileProps {
  readonly settings: Settings;
  readonly save: SettingsProps["data"]["settingsSaves"]["profile"];
  readonly connected: boolean;
  readonly onSave: (changes: ProfileChanges) => void;
}

function Profile({ settings, save, connected, onSave }: ProfileProps) {
  const ctx = usePresentation();
  const { t } = ctx.i18n;
  const zoneProblem = useSaveProblem(save, "timeZone");
  const zone = settings.timeZone;
  const computerZone = deviceZoneOffer(systemTimeZone(), ctx);
  const saveZone = (timeZone: string) => {
    if (isTimeZone(timeZone)) onSave({ timeZone });
  };
  return (
    <>
      <NameRow settings={settings} save={save} readOnly={!connected} onSave={onSave} />
      <SettingSelect
        setting="timeZone"
        hint={(shown) => timeZoneHint(shown, ctx)}
        value={zone}
        options={timeZones(zone).map((value) => ({ value, label: value.replaceAll("_", " ") }))}
        readOnly={!connected}
        problem={zoneProblem}
        onChange={saveZone}
      >
        {connected && computerZone !== null && computerZone.zone !== zone && (
          <Button
            variant="outline"
            size="sm"
            className="h-auto min-h-8 max-w-full self-start py-1 text-start whitespace-normal"
            onClick={() => saveZone(computerZone.zone)}
          >
            {t("settings.timeZone.useComputer", { zone: computerZone.name })}
          </Button>
        )}
      </SettingSelect>
    </>
  );
}

function NameRow({
  settings,
  save,
  readOnly,
  onSave,
}: Omit<ProfileProps, "connected"> & { readonly readOnly: boolean }) {
  const { t } = useI18n();
  const name = useNameField({ saved: settings.operatorName ?? "", save, onSave });
  return (
    <SettingRow
      setting="name"
      labels
      problem={name.refused ? t("settings.saveFailed") : null}
      renderControl={(ids) => (
        <input
          id={ids.control}
          value={name.text}
          maxLength={NAME_LENGTH}
          autoComplete="name"
          placeholder={t("settings.name.placeholder")}
          readOnly={readOnly}
          onChange={(event) => name.type(event.currentTarget.value)}
          onBlur={name.leave}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) name.commit();
          }}
          className={lineField}
        />
      )}
    />
  );
}

/** The language of the interface on this device. */
function Language() {
  const { t } = useI18n();
  const { language } = usePreferences();
  const options: ReadonlyArray<SettingOption<LanguageChoice>> = [
    { value: "system", label: t("settings.system") },
    // Each is named in itself, so it can be found from any other.
    ...LANGUAGES.map((value) => ({ value, label: LANGUAGE_NAMES[value] })),
  ];
  return (
    <SettingSelect setting="language" value={language} options={options} onChange={setLanguage} />
  );
}
