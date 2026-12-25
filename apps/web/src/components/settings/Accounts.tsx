// SPDX-License-Identifier: AGPL-3.0-or-later
import type { HarnessSettingsChanges } from "@j3-bots/client-runtime";
import {
  accountsCheckedAt,
  aiAccountProvider,
  canSetUpAccounts,
  installsHarnesses,
  ownHarness,
  setUpAccounts,
} from "@j3-bots/client-runtime/presentation";
import type { SettingsPlace } from "@j3-bots/client-runtime/settings";
import {
  aiAccountName,
  engineProblem,
  providerCheckChoices,
  providerCheckText,
  screenAccountChoices,
  timeInSentence,
} from "@j3-bots/client-runtime/wording";
import type { EngineStatus, IdleCompaction, ProviderId, ProviderStatus } from "@j3-bots/contracts";
import { useState } from "react";
import { useI18n, usePresentation } from "../../app/context";
import { cn } from "../../lib/cn";
import { AccountSetup, SetUpAccountList } from "../AiAccountSetup";
import { AiAccountList, type ConnectPlace, connectPlaceOf, useWebAiConnect } from "../AiConnect";
import { ProviderRow } from "../EmptyStates";
import { OwnHarnessLine, type ProviderActions } from "../ProviderFix";
import { EndpointForm } from "../ProviderSetup";
import { ProviderUpdate } from "../ProviderUpdate";
import { Section } from "../SettingsSection";
import { Button } from "../ui/button";
import { SkeletonRows } from "../ui/skeleton";
import { SettingAnchor } from "./found";
import { useOffered } from "./offered";
import type { SettingsProps } from "./props";
import {
  OfflineLine,
  PlaceLink,
  SettingSelect,
  SettingsGroup,
  SettingSwitch,
  useSaveProblem,
} from "./rows";

/** Settings → AI accounts: the accounts, then what applies to them all. */
export function AccountsPage({ data, intents }: SettingsProps) {
  const { engine } = data;
  return (
    <>
      <EngineSection
        engine={engine}
        stale={data.engineStale}
        actions={intents.providerActions}
        connect={connectPlaceOf(
          intents.providerSetup === undefined
            ? undefined
            : { ...intents.providerSetup, signIns: data.signIns },
          intents.serverUpdate?.view,
        )}
        onOpen={intents.showSettingsPlace}
      />
      {engine !== null && <ForEveryAccount engine={engine} data={data} intents={intents} />}
    </>
  );
}

/**
 * While J3 Bots cannot run bots, why and what to do; then each AI
 * account, with the same way to connect it as the first run, where it
 * connects (`connect`), and any other provider. Disconnected, it is what the
 * server last reported, muted and said to be so.
 */
export function EngineSection({
  engine,
  stale,
  actions,
  connect = { _tag: "server" },
  onOpen,
}: {
  engine: EngineStatus | null;
  stale: boolean;
  actions: ProviderActions;
  connect?: ConnectPlace;
  onOpen: (place: SettingsPlace) => void;
}) {
  if (engine === null) {
    return (
      <Section>
        <SkeletonRows />
      </Section>
    );
  }
  const others = engine.providers.filter((provider) => provider.harness === "other");
  return (
    <Section>
      <EngineStanding engine={engine} stale={stale} />
      {engine.state._tag === "ready" && !stale && (
        <AccountsChecked engine={engine} actions={actions} />
      )}
      <SettingAnchor setting="accounts">
        <AiAccounts
          engine={engine}
          stale={stale}
          actions={actions}
          connect={connect}
          onOpen={onOpen}
        />
      </SettingAnchor>
      {others.length > 0 && (
        <ul className="flex flex-col gap-1.5 text-sm">
          {others.map((provider) => (
            <ProviderRow
              key={provider.id}
              provider={provider}
              place={connect._tag === "here" ? "this-computer" : "server"}
              actions={actions}
              stale={stale}
            />
          ))}
        </ul>
      )}
    </Section>
  );
}

/** Why J3 Bots cannot run bots now and what to do, and whether that is only what the server last reported. */
function EngineStanding({
  engine,
  stale,
}: {
  readonly engine: EngineStatus;
  readonly stale: boolean;
}) {
  const i18n = useI18n();
  const problem = engineProblem(engine, i18n);
  return (
    <>
      {stale && (
        <p className="text-xs text-muted-foreground">{i18n.t("settings.engine.lastKnown")}</p>
      )}
      {problem !== null && (
        <div className="flex flex-col gap-1">
          {/* Starting, or downloading, is on its way rather than blocked. */}
          <p
            className={cn(
              "text-sm font-medium tabular-nums",
              stale
                ? "text-muted-foreground"
                : engine.state._tag === "starting"
                  ? "text-foreground"
                  : "text-blocked",
            )}
          >
            {problem.title}
          </p>
          <p className="text-sm text-muted-foreground">{problem.body}</p>
        </div>
      )}
    </>
  );
}

/**
 * When the engine last checked the accounts, and Check again, which checks
 * every account that is on now. From a server that says when it checked.
 */
function AccountsChecked({
  engine,
  actions,
}: {
  readonly engine: EngineStatus;
  readonly actions: ProviderActions;
}) {
  const ctx = usePresentation();
  const { t } = ctx.i18n;
  const [asking, setAsking] = useState<"idle" | "asking" | "failed">("idle");
  const checkedAt = accountsCheckedAt(engine);
  if (checkedAt === null) return null;
  const checkAll = () => {
    setAsking("asking");
    const on = setUpAccounts(engine).filter(({ setup }) => setup.enabled);
    void Promise.all(on.map(({ provider }) => actions.recheck(provider.id))).then((took) =>
      setAsking(took.every(Boolean) ? "idle" : "failed"),
    );
  };
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <p role="status" className="text-xs text-muted-foreground">
        {asking === "asking"
          ? t("accounts.checking")
          : asking === "failed"
            ? t("accounts.checkFailed")
            : t("accounts.checked", { when: timeInSentence(checkedAt, ctx) })}
      </p>
      <Button variant="ghost-muted" size="sm" disabled={asking === "asking"} onClick={checkAll}>
        {t("accounts.checkAgain")}
      </Button>
    </div>
  );
}

/**
 * Each AI account, one row each: where it stands with its one button beside
 * it, once it is connected, the version it runs, with Update when a newer
 * one is out, and the way to what the operator set up of it.
 */
function AiAccounts({
  engine,
  stale,
  actions,
  connect,
  onOpen,
}: {
  engine: EngineStatus;
  stale: boolean;
  actions: ProviderActions;
  connect: ConnectPlace;
  onOpen: (place: SettingsPlace) => void;
}) {
  const ai = useWebAiConnect({ engine, connect, actions });
  const version = (provider: ProviderStatus | undefined) => {
    if (provider === undefined) return null;
    const own = ownHarness(provider);
    return own === null ? (
      <ProviderUpdate provider={provider} onUpdate={actions.update} />
    ) : (
      <OwnHarnessLine own={own} actions={actions} />
    );
  };
  return canSetUpAccounts(engine) ? (
    <SetUpAccountList
      ai={ai}
      engine={engine}
      actions={actions}
      stale={stale}
      version={(entry) => version(entry.provider)}
      onOpen={onOpen}
    />
  ) : (
    <AiAccountList
      ai={ai}
      paths
      stale={stale}
      extra={(account) => version(aiAccountProvider(engine, account))}
    />
  );
}

/**
 * What applies to every account: whether the server keeps its own copies of
 * Claude Code and Codex up to date, the account Helping Hand works with, and
 * the way to what is technical.
 */
function ForEveryAccount({ engine, data, intents }: SettingsProps & { engine: EngineStatus }) {
  const i18n = useI18n();
  const { t } = i18n;
  const { settings, connected } = data;
  const save = data.settingsSaves.harnesses;
  const updatesProblem = useSaveProblem(save, "autoUpdateHarnesses");
  const screenProblem = useSaveProblem(save, "screenProvider");
  const checks = useOffered("accountChecks");
  const endpoint = useOffered("endpoint");
  if (settings === null) return null;
  const change = (changes: HarnessSettingsChanges) =>
    intents.updateSettings({ section: "harnesses", changes });
  const { screenProvider } = settings;
  const screenChoices =
    screenProvider === undefined ? [] : screenAccountChoices(engine, screenProvider, i18n);
  return (
    <Section>
      <OfflineLine connected={connected} />
      {installsHarnesses(engine) && (
        <SettingSwitch
          setting="harnessUpdates"
          checked={settings.autoUpdateHarnesses}
          readOnly={!connected}
          problem={updatesProblem}
          onChange={(autoUpdateHarnesses) => change({ autoUpdateHarnesses })}
        />
      )}
      {screenChoices.length > 0 && (
        <SettingSelect
          setting="screenAccount"
          value={screenProvider ?? ""}
          options={screenChoices.map(({ id, name }) => ({ value: id ?? "", label: name }))}
          readOnly={!connected}
          problem={screenProblem}
          onChange={(picked) => {
            const choice = screenChoices.find(({ id }) => (id ?? "") === picked);
            if (choice !== undefined) change({ screenProvider: choice.id });
          }}
        />
      )}
      {(checks || endpoint) && (
        <PlaceLink
          to={{ page: "accounts", sub: { _tag: "advanced" } }}
          label={t("settings.sub.advanced")}
          onOpen={intents.showSettingsPlace}
        />
      )}
    </Section>
  );
}

const idleCompactions: ReadonlyArray<IdleCompaction> = ["before-cache-expires", "on-return", "off"];

/**
 * Settings → AI accounts → Advanced: how often the accounts are checked, when
 * a waiting bot's context is compacted and whether it compacts in the
 * background; and, in the app on the server's own computer, an endpoint
 * instead of the accounts' sign-ins.
 */
export function AccountsAdvancedPage({ data, intents }: SettingsProps) {
  const i18n = useI18n();
  const { t } = i18n;
  const { settings, connected } = data;
  const save = data.settingsSaves.harnesses;
  const checksProblem = useSaveProblem(save, "providerCheckMinutes");
  const compactionProblem = useSaveProblem(save, "idleCompaction");
  const backgroundProblem = useSaveProblem(save, "backgroundCompaction");
  const change = (changes: HarnessSettingsChanges) =>
    intents.updateSettings({ section: "harnesses", changes });
  const minutes = settings?.providerCheckMinutes;
  const compaction = settings?.idleCompaction;
  const background = settings?.backgroundCompaction;
  return (
    <>
      <Section>
        <OfflineLine connected={connected} />
        {minutes !== undefined && (
          <SettingSelect
            setting="accountChecks"
            value={minutes}
            options={providerCheckChoices(minutes).map((each) => ({
              value: each,
              label: providerCheckText(each, i18n),
            }))}
            readOnly={!connected}
            problem={checksProblem}
            onChange={(providerCheckMinutes) => change({ providerCheckMinutes })}
          />
        )}
        {compaction !== undefined && (
          <SettingSelect
            setting="idleCompaction"
            hint={(shown) => t(`accounts.compaction.${shown}.hint`)}
            value={compaction}
            options={idleCompactions.map((each) => ({
              value: each,
              label: t(`accounts.compaction.${each}`),
            }))}
            readOnly={!connected}
            problem={compactionProblem}
            onChange={(idleCompaction) => change({ idleCompaction })}
          />
        )}
        {background !== undefined && (
          <SettingSwitch
            setting="backgroundCompaction"
            checked={background}
            readOnly={!connected}
            problem={backgroundProblem}
            onChange={(backgroundCompaction) => change({ backgroundCompaction })}
          />
        )}
      </Section>
      {intents.providerSetup !== undefined && (
        <SettingsGroup setting="endpoint">
          <EndpointForm onConnect={intents.providerSetup.connectEndpoint} />
        </SettingsGroup>
      )}
    </>
  );
}

/**
 * Settings → AI accounts → one account: whether bots use it, and what the
 * operator set up of it. While the engine lists no account, it stays as last
 * listed (`listedEngine`), with what was typed, and nothing is changed.
 */
export function AccountPage({
  providerId,
  listedEngine,
  data: { engine, engineStale },
  intents,
}: SettingsProps & {
  readonly providerId: ProviderId;
  readonly listedEngine: EngineStatus | null;
}) {
  const entry = setUpAccounts(listedEngine).find(({ provider }) => provider.id === providerId);
  if (engine === null) {
    return (
      <Section>
        <SkeletonRows />
      </Section>
    );
  }
  return (
    <>
      {(engineStale || engine.state._tag !== "ready") && (
        <Section>
          <EngineStanding engine={engine} stale={engineStale} />
        </Section>
      )}
      {entry !== undefined && (
        <AccountSetup
          entry={entry}
          name={aiAccountName(listedEngine, entry.account)}
          readOnly={engineStale || engine.state._tag !== "ready"}
          actions={intents.providerActions}
        />
      )}
    </>
  );
}
