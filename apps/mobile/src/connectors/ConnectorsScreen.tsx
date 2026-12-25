// SPDX-License-Identifier: AGPL-3.0-or-later
import { useConnection, useConnectors } from "@j3-bots/client-runtime/react";
import { grantText } from "@j3-bots/client-runtime/wording";
import type { Connector } from "@j3-bots/contracts";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useLayoutEffect } from "react";
import { View } from "react-native";
import { Quiet, Section, SkeletonRows } from "../components/form.tsx";
import { AfterRows, Rows } from "../components/Rows.tsx";
import type { Screens } from "../navigation.tsx";
import { useBotList, usePresentation } from "../presentation.tsx";
import { SettingAnchor, SettingsScroll } from "../settings/found.tsx";
import { Text } from "../text.tsx";
import { useOpenConnectors } from "./intents.ts";
import { ConnectorTile, OpenRow, StatusWord } from "./parts.tsx";
import { SkillsSection } from "./Skills.tsx";

type Props = NativeStackScreenProps<Screens, "connectors">;

/**
 * Where the operator looks after the services and skills their bots added:
 * their connectors, each with its status and its bots, then the skills. Bots
 * add both in conversation; with none yet, each says so in one line. Each
 * opens its page over this one.
 */
export function ConnectorsScreen({ navigation, route }: Props) {
  const { i18n } = usePresentation();
  const { t } = i18n;
  const open = useOpenConnectors();
  const bots = useBotList();
  const state = useConnectors();
  const connectors = state._tag === "ready" ? state.value : null;
  const connected = useConnection()._tag === "connected";
  const title = t("connectors.title");
  useLayoutEffect(() => {
    navigation.setOptions({ title });
  }, [navigation, title]);

  return (
    <SettingsScroll setting={route.params?.setting}>
      {!connected && (
        <View className="px-5 pt-3">
          <Quiet>{t("connection.changes.offline")}</Quiet>
        </View>
      )}
      <SettingAnchor setting="connectors" section>
        <Section title={t("connectors.yours")}>
          {connectors === null ? (
            <SkeletonRows count={1} />
          ) : (
            <Rows
              items={connectors}
              keyOf={(connector) => connector.id}
              empty={<Quiet>{t("connectors.none")}</Quiet>}
            >
              {(connector) => (
                <YourRow
                  connector={connector}
                  bots={grantText(connector.grant, bots, i18n)}
                  onPress={() =>
                    open({ _tag: "connector", connectorId: connector.id, signIn: false })
                  }
                />
              )}
            </Rows>
          )}
        </Section>
      </SettingAnchor>
      <AfterRows read={connectors !== null}>
        <SettingAnchor setting="skills" section>
          <SkillsSection
            bots={bots}
            onOpen={(skill) => navigation.push("skill", { scope: skill.scope, name: skill.name })}
          />
        </SettingAnchor>
      </AfterRows>
    </SettingsScroll>
  );
}

/** One of the operator's connectors: its status and which bots may use it. */
function YourRow({
  connector,
  bots,
  onPress,
}: {
  readonly connector: Connector;
  readonly bots: string;
  readonly onPress: () => void;
}) {
  return (
    <OpenRow label={connector.name} onPress={onPress}>
      <ConnectorTile name={connector.name} glyph={connector.glyph} />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text numberOfLines={1} className="text-base font-medium text-foreground">
          {connector.name}
        </Text>
        <StatusWord connector={connector} />
      </View>
      <Text className="text-xs text-muted-foreground">{bots}</Text>
    </OpenRow>
  );
}
