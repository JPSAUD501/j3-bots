// SPDX-License-Identifier: AGPL-3.0-or-later
import { useJ3Client, useReadable } from "@j3-bots/client-runtime/react";
import { type Appearance, LANGUAGES } from "@j3-bots/contracts";
import { LANGUAGE_NAMES } from "@j3-bots/i18n";
import { useState } from "react";
import { View } from "react-native";
import { Text } from "../text.tsx";
import { ChoiceRow, Problem, Quiet, Section, Segmented } from "../components/form.tsx";
import { useConfirm } from "../confirm.tsx";
import { useI18n } from "../i18n.ts";
import { ChangeServer } from "../Leave.tsx";
import { session } from "../platform/platform.ts";
import { type LanguageChoice, setLanguage, usePreferences } from "../preferences.ts";
import { usePickAppearance } from "../themes/ThemeRuntime.tsx";
import { useSay } from "../toast.tsx";
import { Button } from "../ui.tsx";
import { SettingAnchor } from "./found.tsx";
import { SettingSection } from "./rows.tsx";
import { ThemesSection } from "./Themes.tsx";

/** The server this phone talks to, and leaving it for another. */
export function ServerSection() {
  const { t } = useI18n();
  const state = useReadable(session.state);
  if (state._tag !== "open") return null;
  return (
    <SettingAnchor setting="changeServer" section>
      <Section title={t("about.server")}>
        <Text selectable face="mono" className="text-sm text-foreground">
          {state.origin.origin}
        </Text>
        <View className="items-start">
          <ChangeServer />
        </View>
      </Section>
    </SettingAnchor>
  );
}

/**
 * Light or dark and the theme, which every device of the person's shows.
 */
export function AppearanceSection() {
  const { t } = useI18n();
  const { appearance } = usePreferences();
  const pickAppearance = usePickAppearance();
  const appearances: ReadonlyArray<{ readonly value: Appearance; readonly label: string }> = [
    { value: "system", label: t("settings.system.short") },
    { value: "light", label: t("settings.light") },
    { value: "dark", label: t("settings.dark") },
  ];
  return (
    <>
      <SettingSection setting="mode">
        <Segmented
          label={t("settings.mode")}
          value={appearance}
          options={appearances}
          onChange={pickAppearance}
        />
      </SettingSection>
      <SettingAnchor setting="theme" section>
        <ThemesSection />
      </SettingAnchor>
    </>
  );
}

/** The language of the interface, this phone's own. */
export function LanguageSection() {
  const { t } = useI18n();
  const { language } = usePreferences();
  // Each language is named in itself, so it can be found from any other.
  const languages: ReadonlyArray<{ readonly value: LanguageChoice; readonly label: string }> = [
    { value: "system", label: t("settings.system") },
    ...LANGUAGES.map((language) => ({ value: language, label: LANGUAGE_NAMES[language] })),
  ];
  return (
    <SettingSection setting="language">
      <View accessibilityRole="radiogroup" className="gap-1">
        {languages.map(({ value, label }) => (
          <ChoiceRow
            key={value}
            kind="one"
            label={label}
            selected={language === value}
            onPress={() => setLanguage(value)}
          />
        ))}
      </View>
    </SettingSection>
  );
}

/** Signing this phone out, ruled off at the end of the devices. */
export function SignOutSection() {
  const { t } = useI18n();
  return (
    <SettingAnchor setting="signOut" section>
      <Section apart title={t("settings.thisPhone")}>
        <Quiet>{t("settings.signOut.hint")}</Quiet>
        <View className="items-start">
          <SignOut />
        </View>
      </Section>
    </SettingAnchor>
  );
}

/**
 * Signs this phone out once the operator confirms, in the runtime's four
 * steps: it stops sending, revokes the pairing on the server when connected,
 * deletes the pairing's drafts and unsent messages, then its credential.
 * Success opens the pairing screen, so only a failure stays shown here.
 */
function SignOut() {
  const { t } = useI18n();
  const client = useJ3Client();
  const say = useSay();
  const confirm = useConfirm();
  const [state, setState] = useState<"idle" | "pending" | "failed">("idle");
  const signOut = () => {
    setState("pending");
    void client.signOut().then((result) => {
      // Paired again meanwhile: the phone stays signed in under that pairing.
      if (result._tag === "paired-anew") {
        say(
          t(
            result.revoked
              ? "settings.signOut.pairedAnew"
              : "settings.signOut.pairedAnewStillListed",
          ),
        );
      }
      setState(result._tag === "failed" ? "failed" : "idle");
    });
  };
  return (
    <View className="items-start gap-1">
      <Button
        variant="destructive"
        label={state === "pending" ? t("settings.signOut.pending") : t("settings.signOut")}
        disabled={state === "pending"}
        onPress={() =>
          confirm({
            title: t("settings.signOut.title"),
            body: t("settings.signOut.body.mobile"),
            cancel: t("settings.signOut.cancel"),
            confirm: t("settings.signOut"),
            onConfirm: signOut,
          })
        }
      />
      <Problem>{state === "failed" ? t("settings.signOut.failed") : null}</Problem>
    </View>
  );
}
