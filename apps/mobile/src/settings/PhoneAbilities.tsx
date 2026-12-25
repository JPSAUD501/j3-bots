// SPDX-License-Identifier: AGPL-3.0-or-later
import { PHONE_ABILITIES, type PhoneAbility } from "@j3-bots/contracts";
import { useCallback, useEffect, useState } from "react";
import { AppState, View } from "react-native";
import { Problem } from "../components/form.tsx";
import { useI18n } from "../i18n.ts";
import { abilityAllowed, askAbility, openAndroidSettings } from "../platform/phoneLink.ts";
import { Text } from "../text.tsx";
import { Button } from "../ui.tsx";
import { SettingSection } from "./rows.tsx";

/** The abilities Android lets the app use now. */
const readAllowed = async (): Promise<ReadonlySet<PhoneAbility>> => {
  const each = await Promise.all(
    PHONE_ABILITIES.map(async (ability) => ((await abilityAllowed(ability)) ? [ability] : [])),
  );
  return new Set(each.flat());
};

/**
 * What bots can use on this phone over its link (decisions 0130 and 0148):
 * every bot may use each ability Android lets the app use, so each shows
 * Allow, which asks Android in its own dialogs, or that it is allowed. What
 * was allowed is taken back in Android's settings, which the page reads
 * again as the app comes back.
 */
export function PhoneAbilitiesSection() {
  const { t } = useI18n();
  const [allowed, setAllowed] = useState<ReadonlySet<PhoneAbility> | null>(null);
  const [asking, setAsking] = useState<PhoneAbility | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const read = useCallback(() => {
    void readAllowed().then(setAllowed);
  }, []);

  useEffect(() => {
    read();
    const listening = AppState.addEventListener("change", (state) => {
      if (state === "active") read();
    });
    return () => listening.remove();
  }, [read]);

  if (allowed === null) return null;

  const allow = (ability: PhoneAbility) => {
    setAsking(ability);
    setProblem(null);
    void askAbility(ability).then((access) => {
      setAsking(null);
      if (access !== "granted") setProblem(t("phone.abilities.refused"));
      read();
    });
  };

  return (
    <SettingSection setting="phoneAbilities">
      <Text className="text-xs text-muted-foreground">{t("phone.abilities.hint")}</Text>
      {PHONE_ABILITIES.map((ability) => (
        <View key={ability} className="min-h-11 flex-row items-center gap-3">
          <View className="min-w-0 flex-1 gap-0.5">
            <Text className="text-base text-foreground">{t(`phone.ability.${ability}`)}</Text>
            <Text className="text-xs text-muted-foreground">
              {t(`phone.ability.${ability}.hint`)}
            </Text>
          </View>
          {allowed.has(ability) ? (
            <Text className="text-sm text-muted-foreground">{t("phone.abilities.allowed")}</Text>
          ) : (
            <Button
              label={t("phone.abilities.allow")}
              accessibilityLabel={`${t("phone.abilities.allow")}: ${t(`phone.ability.${ability}`)}`}
              held={asking === ability}
              disabled={asking !== null}
              onPress={() => allow(ability)}
            />
          )}
        </View>
      ))}
      <Problem>{problem}</Problem>
      <View className="items-start">
        <Button label={t("phone.abilities.settings")} onPress={openAndroidSettings} />
      </View>
    </SettingSection>
  );
}
