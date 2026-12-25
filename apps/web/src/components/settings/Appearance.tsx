// SPDX-License-Identifier: AGPL-3.0-or-later
import { useI18n } from "../../app/context";
import { usePreferences } from "../../preferences/preferences";
import { usePickAppearance } from "../../themes/ThemeRuntime";
import { Section } from "../SettingsSection";
import { ThemeSettings } from "../ThemeSettings";
import { SettingChoice } from "./rows";

/** Light or dark and the theme, which every device of the person's shows. */
export function AppearancePage() {
  const { t } = useI18n();
  const { appearance } = usePreferences();
  return (
    <Section>
      <SettingChoice
        setting="mode"
        value={appearance}
        options={[
          { value: "system", label: t("settings.system.short") },
          { value: "light", label: t("settings.light") },
          { value: "dark", label: t("settings.dark") },
        ]}
        onChange={usePickAppearance()}
      />
      <ThemeSettings />
    </Section>
  );
}
