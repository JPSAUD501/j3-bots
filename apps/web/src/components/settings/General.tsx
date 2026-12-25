// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ProfileChanges } from "@j3-bots/client-runtime";
import { deviceZoneOffer, timeZoneHint } from "@j3-bots/client-runtime/wording";
import { LANGUAGES, type Settings, TimeZone } from "@j3-bots/contracts";
import { LANGUAGE_NAMES } from "@j3-bots/i18n";
import * as Schema from "effect/Schema";
import { useEffect, useEffectEvent, useState } from "react";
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
  const nameProblem = useSaveProblem(save, "operatorName");
  const zoneProblem = useSaveProblem(save, "timeZone");
  const zone = settings.timeZone;
  const computerZone = deviceZoneOffer(systemTimeZone(), ctx);
  const saveZone = (timeZone: string) => {
    if (isTimeZone(timeZone)) onSave({ timeZone });
  };
  return (
    <>
      <SettingRow
        setting="name"
        labels
        problem={nameProblem}
        renderControl={(ids) => (
          <NameField
            id={ids.control}
            saved={settings.operatorName ?? ""}
            readOnly={!connected}
            onSave={(name) => onSave({ operatorName: name === "" ? null : name })}
          />
        )}
      />
      <SettingSelect
        setting="timeZone"
        hint={timeZoneHint(zone, ctx)}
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
            className="self-start"
            onClick={() => saveZone(computerZone.zone)}
          >
            {t("settings.timeZone.useComputer", { zone: computerZone.name })}
          </Button>
        )}
      </SettingSelect>
    </>
  );
}

/** The name, saved as the operator leaves the field, presses Enter or closes Settings. */
function NameField({
  id,
  saved,
  readOnly,
  onSave,
}: {
  readonly id: string;
  readonly saved: string;
  readonly readOnly: boolean;
  readonly onSave: (name: string) => void;
}) {
  const { t } = useI18n();
  /** What is typed and not saved yet; null while the field shows the saved name. */
  const [typed, setTyped] = useState<string | null>(null);
  const commit = () => {
    if (typed === null) return;
    const name = typed.trim();
    setTyped(null);
    if (name !== saved) onSave(name);
  };
  // Settings can close with the field still in focus, which leaves it without a blur.
  const commitOnLeaving = useEffectEvent(commit);
  useEffect(() => () => commitOnLeaving(), []);
  return (
    <input
      id={id}
      value={typed ?? saved}
      maxLength={NAME_LENGTH}
      autoComplete="name"
      placeholder={t("settings.name.placeholder")}
      readOnly={readOnly}
      onChange={(event) => setTyped(event.currentTarget.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.nativeEvent.isComposing) commit();
      }}
      className={lineField}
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
