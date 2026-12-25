// SPDX-License-Identifier: AGPL-3.0-or-later
import type { HarnessSettingsChanges, SettingsSaves } from "@j3-bots/client-runtime";
import type { EngineStatus, IdleCompaction } from "@j3-bots/contracts";
import {
  accountsCheckedAt,
  type AiAccount,
  aiAccountProvider,
  canSetUpAccounts,
  installsHarnesses,
  ownHarness,
  setUpAccounts,
} from "@j3-bots/client-runtime/presentation";
import {
  useConnection,
  useEngineStatus,
  useJ3Client,
  useReadable,
  useSaveFailed,
  useSettings,
} from "@j3-bots/client-runtime/react";
import {
  engineProblem,
  providerCheckChoices,
  providerCheckText,
  screenAccountChoices,
  timeInSentence,
} from "@j3-bots/client-runtime/wording";
import { useState } from "react";
import { View } from "react-native";
import { AiAccountList, useMobileAiConnect } from "../components/AiConnect.tsx";
import { OwnHarnessLine, ProviderRow, ProviderUpdate } from "../components/Engine.tsx";
import { Quiet, Section, SkeletonRows } from "../components/form.tsx";
import { useI18n } from "../i18n.ts";
import { usePresentation } from "../presentation.tsx";
import { Text } from "../text.tsx";
import { Button } from "../ui.tsx";
import { SetUpAccounts } from "./Accounts.tsx";
import { SettingAnchor } from "./found.tsx";
import { PlaceRow, SettingChoice, SettingSwitch } from "./rows.tsx";
import { useChangeSetting } from "./save.ts";

/**
 * While J3 Bots cannot run bots, why and what to do; then each AI
 * account, with the same way to connect it as the first run, and on a server
 * that lets the operator set them up, what they set up of each, any other
 * provider; and what applies to them all.
 * Disconnected, it is what the server last reported, muted and said to be so.
 */
export function ProvidersSection() {
  const i18n = useI18n();
  const { t } = i18n;
  const status = useEngineStatus();
  const connected = useConnection()._tag === "connected";
  if (status._tag !== "ready") {
    return (
      <Section>
        <SkeletonRows />
      </Section>
    );
  }
  const { value: engine, stale } = status;
  const problem = engineProblem(engine, i18n);
  return (
    <>
      <Section>
        {stale && <Quiet>{t("settings.engine.lastKnown")}</Quiet>}
        {problem !== null && (
          <View className="gap-1">
            {/* Starting, or downloading, is on its way rather than blocked. */}
            <Text
              className={`text-sm font-medium tabular-nums ${
                stale
                  ? "text-muted-foreground"
                  : engine.state._tag === "starting"
                    ? "text-foreground"
                    : "text-blocked"
              }`}
            >
              {problem.title}
            </Text>
            <Quiet>{problem.body}</Quiet>
          </View>
        )}
        {problem === null && !stale && connected && <AccountsChecked engine={engine} />}
        <SettingAnchor setting="accounts">
          {canSetUpAccounts(engine) ? (
            <SetUpAccounts engine={engine} stale={stale} />
          ) : (
            <AiAccounts engine={engine} stale={stale} />
          )}
        </SettingAnchor>
        {engine.providers
          .filter((provider) => provider.harness === "other")
          .map((provider) => (
            <ProviderRow key={provider.id} provider={provider} stale={stale} />
          ))}
      </Section>
      <ForEveryAccount engine={engine} connected={connected} />
    </>
  );
}

/**
 * Each AI account, one row each: where it stands with its one button beside
 * it, and once it is connected, the version it runs, with Update when a
 * newer one is out.
 */
function AiAccounts(props: { readonly engine: EngineStatus; readonly stale: boolean }) {
  const ai = useMobileAiConnect(props.engine);
  const version = (account: AiAccount) => {
    const provider = aiAccountProvider(props.engine, account);
    if (provider === undefined) return null;
    const own = ownHarness(provider);
    return own === null ? <ProviderUpdate provider={provider} /> : <OwnHarnessLine own={own} />;
  };
  return <AiAccountList ai={ai} stale={props.stale} extra={version} />;
}

/**
 * When the engine last checked the accounts the operator set up, and a
 * button that has it check every one that is on again now. Shows nothing
 * from a server that reports no check time.
 */
function AccountsChecked(props: { readonly engine: EngineStatus }) {
  const ctx = usePresentation();
  const { t } = ctx.i18n;
  const client = useJ3Client();
  const [asking, setAsking] = useState<"idle" | "asking" | "failed">("idle");
  const checkedAt = accountsCheckedAt(props.engine);
  if (checkedAt === null) return null;
  const checkAll = () => {
    setAsking("asking");
    const on = setUpAccounts(props.engine).filter(({ setup }) => setup.enabled);
    void Promise.all(on.map(({ provider }) => client.recheckProvider(provider.id))).then(
      (results) => setAsking(results.every((result) => result._tag === "done") ? "idle" : "failed"),
    );
  };
  return (
    <View className="flex-row flex-wrap items-center justify-between gap-x-3">
      <Text
        accessibilityRole={asking === "failed" ? "alert" : undefined}
        className={`text-xs ${asking === "failed" ? "text-blocked" : "text-muted-foreground"}`}
      >
        {asking === "asking"
          ? t("accounts.checking")
          : asking === "failed"
            ? t("accounts.checkFailed")
            : t("accounts.checked", { when: timeInSentence(checkedAt, ctx) })}
      </Text>
      <Button
        variant="quiet"
        label={t("accounts.checkAgain")}
        held={asking === "asking"}
        onPress={checkAll}
      />
    </View>
  );
}

/**
 * What applies to every account: whether the server keeps its own copies of
 * Claude Code and Codex up to date, the account Helping Hand works with, and
 * the way to what is technical. A server that predates one shows nothing of it.
 */
function ForEveryAccount({
  engine,
  connected,
}: {
  readonly engine: EngineStatus;
  readonly connected: boolean;
}) {
  const i18n = useI18n();
  const { t } = i18n;
  const client = useJ3Client();
  const settings = useSettings();
  const save: SettingsSaves["harnesses"] = useReadable(client.settingsSaves.harnesses);
  const updatesFailed = useSaveFailed(save, "autoUpdateHarnesses");
  const screenFailed = useSaveFailed(save, "screenProvider");
  const change = useChangeSetting();
  if (settings._tag !== "ready") return null;
  const { autoUpdateHarnesses, screenProvider, providerCheckMinutes } = settings.value;
  const screenChoices =
    screenProvider === undefined ? [] : screenAccountChoices(engine, screenProvider, i18n);
  return (
    <Section>
      <View className="gap-4">
        {!connected && <Quiet>{t("settings.save.offline")}</Quiet>}
        {installsHarnesses(engine) && (
          <SettingSwitch
            setting="harnessUpdates"
            value={autoUpdateHarnesses}
            readOnly={!connected}
            failed={updatesFailed}
            onChange={(on) =>
              change({ section: "harnesses", changes: { autoUpdateHarnesses: on } })
            }
          />
        )}
        {screenProvider !== undefined && screenChoices.length > 0 && (
          <SettingChoice
            setting="screenAccount"
            value={screenProvider}
            options={screenChoices.map(({ id, name }) => ({ value: id, label: name }))}
            readOnly={!connected}
            failed={screenFailed}
            onChange={(picked) =>
              change({ section: "harnesses", changes: { screenProvider: picked } })
            }
          />
        )}
        {providerCheckMinutes !== undefined && (
          <PlaceRow
            to={{ page: "accounts", sub: { _tag: "advanced" } }}
            label={t("settings.sub.advanced")}
          />
        )}
      </View>
    </Section>
  );
}

const idleCompactions: ReadonlyArray<IdleCompaction> = ["before-cache-expires", "on-return", "off"];

/**
 * Settings → AI accounts → Advanced: how often the accounts are checked, when
 * a waiting bot's context is compacted, and whether it compacts in the
 * background. A server that predates them shows nothing.
 */
export function AccountsAdvanced({ connected }: { readonly connected: boolean }) {
  const i18n = useI18n();
  const { t } = i18n;
  const client = useJ3Client();
  const settings = useSettings();
  const save: SettingsSaves["harnesses"] = useReadable(client.settingsSaves.harnesses);
  const checksFailed = useSaveFailed(save, "providerCheckMinutes");
  const compactionFailed = useSaveFailed(save, "idleCompaction");
  const backgroundFailed = useSaveFailed(save, "backgroundCompaction");
  const send = useChangeSetting();
  if (settings._tag !== "ready") {
    return (
      <Section>
        <SkeletonRows />
      </Section>
    );
  }
  const {
    providerCheckMinutes: minutes,
    idleCompaction: compaction,
    backgroundCompaction: background,
  } = settings.value;
  const change = (changes: HarnessSettingsChanges) => send({ section: "harnesses", changes });
  return (
    <Section>
      <View className="gap-4">
        {!connected && <Quiet>{t("settings.save.offline")}</Quiet>}
        {minutes !== undefined && (
          <SettingChoice
            setting="accountChecks"
            value={minutes}
            options={providerCheckChoices(minutes).map((each) => ({
              value: each,
              label: providerCheckText(each, i18n),
            }))}
            readOnly={!connected}
            failed={checksFailed}
            onChange={(providerCheckMinutes) => change({ providerCheckMinutes })}
          />
        )}
        {compaction !== undefined && (
          <SettingChoice
            setting="idleCompaction"
            value={compaction}
            options={idleCompactions.map((each) => ({
              value: each,
              label: t(`accounts.compaction.${each}`),
              description: t(`accounts.compaction.${each}.hint`),
            }))}
            readOnly={!connected}
            failed={compactionFailed}
            onChange={(idleCompaction) => change({ idleCompaction })}
          />
        )}
        {background !== undefined && (
          <SettingSwitch
            setting="backgroundCompaction"
            value={background}
            readOnly={!connected}
            failed={backgroundFailed}
            onChange={(backgroundCompaction) => change({ backgroundCompaction })}
          />
        )}
      </View>
    </Section>
  );
}
