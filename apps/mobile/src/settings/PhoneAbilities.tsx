// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type BotId,
  PHONE_ABILITIES,
  type PhoneAbility,
  type PhoneAbilityGrant,
} from "@j3-bots/contracts";
import { useConnection, useJ3Client } from "@j3-bots/client-runtime/react";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { BotAvatar } from "../components/avatar/BotAvatar.tsx";
import { ChoiceRow, Problem, Section, SwitchRow } from "../components/form.tsx";
import { useI18n } from "../i18n.ts";
import { askAbility, keepAbilities } from "../platform/phoneLink.ts";
import { useBotList } from "../presentation.tsx";
import { Text } from "../text.tsx";

/**
 * What bots can use on this phone over its link (decision 0131): a switch
 * for each ability, which asks Android for what it needs as it turns on, for
 * the primary bot at first; once on, the bots that can use it. The server
 * keeps which bots can use what; the phone keeps which abilities are on, and
 * does nothing a bot asks with any other.
 */
export function PhoneAbilitiesSection() {
  const { t } = useI18n();
  const client = useJ3Client();
  const connected = useConnection()._tag === "connected";
  const bots = useBotList();
  const [grants, setGrants] = useState<ReadonlyArray<PhoneAbilityGrant> | null>(null);
  const [saving, setSaving] = useState<PhoneAbility | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const show = (next: ReadonlyArray<PhoneAbilityGrant>) => {
    setGrants(next);
    keepAbilities(next.map(({ ability }) => ability));
  };

  // Read again each time the app connects, and kept on the phone as the server has them.
  useEffect(() => {
    if (!connected) return;
    let current = true;
    void client.phoneAbilities.read().then((result) => {
      if (!current || result._tag !== "done") return;
      setGrants(result.value);
      keepAbilities(result.value.map(({ ability }) => ability));
    });
    return () => {
      current = false;
    };
  }, [client, connected]);

  if (grants === null) return null;

  const save = (ability: PhoneAbility, botIds: ReadonlyArray<BotId> | null) => {
    setSaving(ability);
    setProblem(null);
    void client.phoneAbilities.set(ability, botIds).then((result) => {
      setSaving(null);
      if (result._tag === "done") show(result.value);
      else setProblem(t("phone.abilities.failed"));
    });
  };

  const turnOn = (ability: PhoneAbility) => {
    setProblem(null);
    void askAbility(ability).then((access) => {
      if (access !== "granted") return setProblem(t("phone.abilities.refused"));
      const primary = bots.find((bot) => bot.primary) ?? bots[0];
      save(ability, primary === undefined ? [] : [primary.id]);
    });
  };

  return (
    <Section open title={t("phone.abilities.title")}>
      <Text className="text-xs text-muted-foreground">{t("phone.abilities.hint")}</Text>
      {PHONE_ABILITIES.map((ability) => {
        const grant = grants.find((each) => each.ability === ability);
        const busy = !connected || saving !== null;
        return (
          <View key={ability} className="gap-2">
            <SwitchRow
              label={t(`phone.ability.${ability}`)}
              hint={t(`phone.ability.${ability}.hint`)}
              value={grant !== undefined}
              readOnly={busy}
              onChange={(on) => (on ? turnOn(ability) : save(ability, null))}
            />
            {grant !== undefined && (
              <View className="gap-1 pl-3" accessibilityLabel={t("phone.abilities.bots")}>
                {bots.map((bot) => {
                  const chosen = grant.botIds.includes(bot.id);
                  return (
                    <ChoiceRow
                      key={bot.id}
                      kind="any"
                      label={bot.profile.name}
                      selected={chosen}
                      unavailable={busy}
                      leading={
                        <BotAvatar
                          avatar={bot.profile.avatar}
                          seed={bot.id}
                          state="idle"
                          size={24}
                          still
                        />
                      }
                      onPress={() =>
                        save(
                          ability,
                          chosen
                            ? grant.botIds.filter((id) => id !== bot.id)
                            : [...grant.botIds, bot.id],
                        )
                      }
                    />
                  );
                })}
              </View>
            )}
          </View>
        );
      })}
      <Problem>{problem}</Problem>
    </Section>
  );
}
