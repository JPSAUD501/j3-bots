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
import {
  ChoiceRow,
  Problem,
  Quiet,
  Section,
  SkeletonRows,
  SwitchRow,
} from "../components/form.tsx";
import { useI18n } from "../i18n.ts";
import { usePresentation } from "../presentation.tsx";
import { Text } from "../text.tsx";
import { Button } from "../ui.tsx";
import { SetUpAccounts } from "./Accounts.tsx";

/**
 * Whether J3 Bots can run bots, and if not, why and what to do; then each AI
 * account, with the same way to connect it as the first run, and on a server
 * that lets the operator set them up, what they set up of each, any other
 * provider, and, on a server that installs its own copies of the harnesses,
 * whether it keeps them up to date by itself; then whether the harnesses
 * suggest the operator's next message, and, folded under Advanced, how often
 * the accounts are checked and when a waiting bot's context is compacted.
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
    <Section>
      {stale && <Quiet>{t("settings.engine.lastKnown")}</Quiet>}
      {problem === null ? (
        <Text className={`text-sm ${stale ? "text-muted-foreground" : "text-foreground"}`}>
          {t("settings.engine.ready", { version: engine.pinnedVersion })}
        </Text>
      ) : (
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
      {canSetUpAccounts(engine) ? (
        <SetUpAccounts engine={engine} stale={stale} />
      ) : (
        <AiAccounts engine={engine} stale={stale} />
      )}
      {engine.providers
        .filter((provider) => provider.harness === "other")
        .map((provider) => (
          <ProviderRow key={provider.id} provider={provider} stale={stale} />
        ))}
      {installsHarnesses(engine) && (
        <HarnessSwitch setting="autoUpdateHarnesses" connected={connected} />
      )}
      <HarnessSwitch setting="suggestReplies" connected={connected} />
      <ScreenAccount engine={engine} connected={connected} />
      <AccountsAdvanced connected={connected} />
    </Section>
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

/** The harness settings Providers offers as switches, and the words of each. */
const harnessSwitches = {
  autoUpdateHarnesses: {
    label: "settings.engine.autoUpdate",
    hint: "settings.engine.autoUpdate.body",
  },
  suggestReplies: {
    label: "settings.engine.suggestReplies",
    hint: "settings.engine.suggestReplies.body",
  },
} as const;

/**
 * One of what the harnesses do on their own: whether the server keeps its
 * own copies of Claude Code and Codex up to date, or whether they guess the
 * operator's next message. Saves at once, as the notification switches do;
 * a server that predates the setting shows nothing.
 */
function HarnessSwitch(props: {
  readonly setting: keyof typeof harnessSwitches;
  readonly connected: boolean;
}) {
  const { t } = useI18n();
  const client = useJ3Client();
  const settings = useSettings();
  const save: SettingsSaves["harnesses"] = useReadable(client.settingsSaves.harnesses);
  const saving = save._tag === "saving";
  // A save under way when Settings opened is followed by the switch it changes.
  const [watching, setWatching] = useState(saving && save.changes[props.setting] !== undefined);
  if (settings._tag !== "ready") return null;
  const current = settings.value[props.setting];
  if (current === null) return null;
  const readOnly = saving || !props.connected;
  const words = harnessSwitches[props.setting];
  return (
    <View className="gap-1">
      <SwitchRow
        label={t(words.label)}
        hint={t(words.hint)}
        value={(saving ? save.changes[props.setting] : undefined) ?? current}
        readOnly={readOnly}
        onChange={(on) => {
          if (readOnly) return;
          setWatching(true);
          void client.updateSettings({ section: "harnesses", changes: { [props.setting]: on } });
        }}
      />
      {/* Only under the switch whose save failed: the two share one save. */}
      <Problem>
        {watching && save._tag === "failed" && save.changes[props.setting] !== undefined
          ? t("settings.saveFailed")
          : null}
      </Problem>
    </View>
  );
}

/**
 * The account a bot on the person's computer's screen runs on (decision
 * 0192). Saves as it is chosen; a server that predates it shows nothing.
 */
function ScreenAccount(props: { readonly engine: EngineStatus; readonly connected: boolean }) {
  const i18n = useI18n();
  const { t } = i18n;
  const client = useJ3Client();
  const settings = useSettings();
  const save: SettingsSaves["harnesses"] = useReadable(client.settingsSaves.harnesses);
  const saving = save._tag === "saving";
  // A save under way when Settings opened is followed by the choice it changes.
  const [watching, setWatching] = useState(saving && save.changes.screenProvider !== undefined);
  if (settings._tag !== "ready") return null;
  const current = settings.value.screenProvider;
  if (current === undefined) return null;
  const chosen =
    saving && save.changes.screenProvider !== undefined ? save.changes.screenProvider : current;
  const choices = screenAccountChoices(props.engine, chosen, i18n);
  if (choices.length === 0) return null;
  const readOnly = saving || !props.connected;
  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={t("accounts.screen")}
      className="gap-1"
    >
      <Text className="text-xs font-medium text-muted-foreground">{t("accounts.screen")}</Text>
      {choices.map((choice) => (
        <ChoiceRow
          key={choice.id ?? ""}
          kind="one"
          label={choice.name}
          selected={choice.id === chosen}
          unavailable={readOnly}
          onPress={() => {
            if (readOnly) return;
            setWatching(true);
            void client.updateSettings({
              section: "harnesses",
              changes: { screenProvider: choice.id },
            });
          }}
        />
      ))}
      <Quiet>{t("accounts.screen.hint")}</Quiet>
      <Problem>
        {watching && save._tag === "failed" && save.changes.screenProvider !== undefined
          ? t("settings.saveFailed")
          : null}
      </Problem>
    </View>
  );
}

const idleCompactions: ReadonlyArray<IdleCompaction> = ["before-cache-expires", "on-return", "off"];

/**
 * What applies to every account, folded under Advanced: how often they are
 * checked, when a waiting bot's context is compacted, and whether it
 * compacts in the background. Each is saved as it is chosen; a server that
 * predates them shows nothing.
 */
function AccountsAdvanced(props: { readonly connected: boolean }) {
  const i18n = useI18n();
  const { t } = i18n;
  const client = useJ3Client();
  const settings = useSettings();
  const save: SettingsSaves["harnesses"] = useReadable(client.settingsSaves.harnesses);
  const [open, setOpen] = useState(false);
  const [watching, setWatching] = useState(false);
  if (settings._tag !== "ready") return null;
  const {
    providerCheckMinutes: minutes,
    idleCompaction: compaction,
    backgroundCompaction: background,
  } = settings.value;
  if (minutes === undefined || compaction === undefined) return null;
  const saving = save._tag === "saving";
  const readOnly = saving || !props.connected;
  const shownMinutes = (saving ? save.changes.providerCheckMinutes : undefined) ?? minutes;
  const shownCompaction = (saving ? save.changes.idleCompaction : undefined) ?? compaction;
  const shownBackground = (saving ? save.changes.backgroundCompaction : undefined) ?? background;
  const choose = (changes: HarnessSettingsChanges) => {
    if (readOnly) return;
    setWatching(true);
    void client.updateSettings({ section: "harnesses", changes });
  };
  return (
    <View className="gap-3">
      <View className="items-start">
        <Button
          variant="quiet"
          label={t("providers.endpoint.open")}
          expanded={open}
          onPress={() => setOpen(!open)}
        />
      </View>
      {open && (
        <>
          <View
            accessibilityRole="radiogroup"
            accessibilityLabel={t("accounts.checks")}
            className="gap-1"
          >
            <Text className="text-xs font-medium text-muted-foreground">
              {t("accounts.checks")}
            </Text>
            {providerCheckChoices(shownMinutes).map((each) => (
              <ChoiceRow
                key={each}
                kind="one"
                label={providerCheckText(each, i18n)}
                selected={each === shownMinutes}
                unavailable={readOnly}
                onPress={() => choose({ providerCheckMinutes: each })}
              />
            ))}
            <Quiet>{t("accounts.checks.hint")}</Quiet>
          </View>
          <View
            accessibilityRole="radiogroup"
            accessibilityLabel={t("accounts.compaction")}
            className="gap-1"
          >
            <Text className="text-xs font-medium text-muted-foreground">
              {t("accounts.compaction")}
            </Text>
            {idleCompactions.map((each) => (
              <ChoiceRow
                key={each}
                kind="one"
                label={t(`accounts.compaction.${each}`)}
                description={t(`accounts.compaction.${each}.hint`)}
                selected={each === shownCompaction}
                unavailable={readOnly}
                onPress={() => choose({ idleCompaction: each })}
              />
            ))}
          </View>
          {shownBackground !== undefined && (
            <SwitchRow
              label={t("accounts.backgroundCompaction")}
              hint={t("accounts.backgroundCompaction.hint")}
              value={shownBackground}
              readOnly={readOnly}
              onChange={(on) => choose({ backgroundCompaction: on })}
            />
          )}
          <Problem>
            {watching &&
            save._tag === "failed" &&
            (save.changes.providerCheckMinutes !== undefined ||
              save.changes.idleCompaction !== undefined ||
              save.changes.backgroundCompaction !== undefined)
              ? t("settings.saveFailed")
              : null}
          </Problem>
        </>
      )}
    </View>
  );
}
