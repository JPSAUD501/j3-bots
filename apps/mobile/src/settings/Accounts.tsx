// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type AccountEdits,
  type AccountField,
  accountPatch,
  newAccountName,
  noAccountEdits,
  ownHarness,
  type SetUpAccount,
  setUpAccounts,
} from "@j3-bots/client-runtime/presentation";
import {
  useConnection,
  useEngineStatus,
  useJ3Client,
  useListedEngine,
} from "@j3-bots/client-runtime/react";
import { aiAccountName } from "@j3-bots/client-runtime/wording";
import type { EngineStatus, ProviderId, SignInHarness } from "@j3-bots/contracts";
import { useIsFocused, useNavigation } from "@react-navigation/native";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { SetUpAccountRow } from "../components/AiConnect.tsx";
import { EngineStanding, OwnHarnessLine, ProviderUpdate } from "../components/Engine.tsx";
import {
  DeleteButton,
  Problem,
  Section,
  SkeletonRows,
  SwitchRow,
  TextField,
  useDiscardGuard,
} from "../components/form.tsx";
import { Sheet } from "../components/Sheet.tsx";
import { useI18n } from "../i18n.ts";
import type { Navigation } from "../navigation.tsx";
import { Text } from "../text.tsx";
import { Button } from "../ui.tsx";
import { PlaceRow } from "./rows.tsx";
import { useNotSaved } from "./save.ts";

// Settings' AI accounts on a server that lets the operator set each up:
// each Claude Code and Codex account with where it stands and the way to
// its page, which has its switch, name, program, launch options and the
// folder of its sign-in; then adding another. The web draws the same.

/** The words of each harness's new account. */
const addWords = {
  "claude-code": { label: "accounts.add.claude-code", base: "accounts.add.name.claude-code" },
  codex: { label: "accounts.add.codex", base: "accounts.add.name.codex" },
} as const satisfies Record<SignInHarness, { readonly label: string; readonly base: string }>;

const harnesses = ["claude-code", "codex"] as const satisfies ReadonlyArray<SignInHarness>;

/** Every account the operator set up, one row each, and Add account under them. */
export function SetUpAccounts(props: { readonly engine: EngineStatus; readonly stale: boolean }) {
  const { t } = useI18n();
  return (
    <View accessibilityLabel={t("ai.choice.label")} className="w-full gap-2">
      {setUpAccounts(props.engine).map((each) => (
        <AccountRow
          key={each.provider.id}
          engine={props.engine}
          account={each}
          stale={props.stale}
        />
      ))}
      {!props.stale && <AddAccount engine={props.engine} />}
    </View>
  );
}

/**
 * One account: its row, with the version it runs once connected, and the way
 * to its page. Its switch is here too while it is off, or was as the page
 * opened, since turning it back on is then the one thing to do about it.
 */
function AccountRow(props: {
  readonly engine: EngineStatus;
  readonly account: SetUpAccount;
  readonly stale: boolean;
}) {
  const { t } = useI18n();
  const { provider, setup, account } = props.account;
  const own = ownHarness(provider);
  const name = aiAccountName(props.engine, account);
  const [wasOff, setWasOff] = useState(!setup.enabled);
  if (!setup.enabled && !wasOff) setWasOff(true);
  return (
    <SetUpAccountRow
      engine={props.engine}
      account={account}
      stale={props.stale}
      settings={
        <View className="border-t border-border pt-1">
          {wasOff && (
            <AccountSwitch account={props.account} name={name} readOnly={props.stale} underStatus />
          )}
          <PlaceRow
            to={{ page: "accounts", sub: { _tag: "account", providerId: provider.id } }}
            label={t("accounts.options", { name })}
          />
        </View>
      }
    >
      {own === null ? <ProviderUpdate provider={provider} /> : <OwnHarnessLine own={own} />}
    </SetUpAccountRow>
  );
}

/** A request this screen made of an account: under way, or the last one the server refused. */
type Asking = "idle" | "asking" | "failed";

/**
 * Whether bots use the account, which saves at once, and what turning it off
 * does, or did. `underStatus`: under the account's own line, which says when
 * it is off.
 */
function AccountSwitch({
  account: { provider, setup },
  name,
  readOnly,
  underStatus = false,
}: {
  readonly account: SetUpAccount;
  readonly name: string;
  readonly readOnly: boolean;
  readonly underStatus?: boolean;
}) {
  const { t } = useI18n();
  const client = useJ3Client();
  const notSaved = useNotSaved();
  const [asked, setAsked] = useState<boolean | null>(null);
  const [failed, setFailed] = useState(false);
  const on = asked ?? setup.enabled;
  return (
    <View className="gap-1">
      <SwitchRow
        label={t("accounts.use", { name })}
        {...(underStatus && !on ? {} : { hint: t(on ? "accounts.on" : "accounts.off") })}
        value={on}
        readOnly={readOnly || asked !== null}
        onChange={(enabled) => {
          setAsked(enabled);
          setFailed(false);
          void client.setUpAccount(provider.id, { enabled }).then((result) => {
            setAsked(null);
            if (result._tag === "done") return;
            setFailed(true);
            notSaved();
          });
        }}
      />
      <Problem>{failed ? t("accounts.saveFailed") : null}</Problem>
    </View>
  );
}

/**
 * Settings → AI accounts → one account: whether bots use it, and what the
 * operator set up of it. While the engine lists no account, it stays as last
 * listed, with what was typed, and nothing is changed.
 */
export function AccountSection({ providerId }: { readonly providerId: ProviderId }) {
  const status = useEngineStatus();
  const engine = status._tag === "ready" ? status.value : null;
  const listed = useListedEngine(engine);
  const account = setUpAccounts(listed).find(({ provider }) => provider.id === providerId);
  const navigation = useNavigation<Navigation>();
  // Removed, here or on another device: the page closes, once it is the one in front.
  const inFront = useIsFocused();
  const closes = engine?.state._tag === "ready" && account === undefined && inFront;
  useEffect(() => {
    if (closes) navigation.goBack();
  }, [closes, navigation]);
  if (status._tag !== "ready") {
    return (
      <Section>
        <SkeletonRows />
      </Section>
    );
  }
  const { value, stale } = status;
  const readOnly = stale || value.state._tag !== "ready";
  return (
    <Section>
      <View className="gap-4">
        <EngineStanding engine={value} stale={stale} />
        {account !== undefined && (
          <>
            <AccountSwitch
              account={account}
              name={aiAccountName(listed, account.account)}
              readOnly={readOnly}
            />
            <AccountForm
              account={account}
              name={aiAccountName(listed, account.account)}
              offline={readOnly}
            />
          </>
        )}
      </View>
    </Section>
  );
}

/**
 * An account's name, program and launch options, saved together, the folder
 * its sign-in is kept in, and Remove for one the operator added.
 */
function AccountForm({
  account,
  name,
  offline,
}: {
  readonly account: SetUpAccount;
  readonly name: string;
  /** The server is out of reach, or the engine is not running: nothing here can be saved, or typed. */
  readonly offline: boolean;
}) {
  const { t } = useI18n();
  const client = useJ3Client();
  const navigation = useNavigation<Navigation>();
  const { provider, setup } = account;
  const [edits, setEdits] = useState<AccountEdits>(noAccountEdits);
  const [saving, setSaving] = useState<Asking>("idle");
  const [removeFailed, setRemoveFailed] = useState(false);
  const notSaved = useNotSaved();
  const patch = accountPatch(provider.name, setup, edits);
  const leave = useDiscardGuard(patch._tag !== "unchanged" && saving !== "asking");
  const readOnly = offline || saving === "asking";
  const fieldError = (field: AccountField, words: string) =>
    patch._tag === "invalid" && patch.fields.has(field) ? words : null;
  const edit = (change: Partial<AccountEdits>) => {
    setEdits((current) => ({ ...current, ...change }));
    if (saving === "failed") setSaving("idle");
  };
  return (
    <View className="gap-4">
      <TextField
        label={t("accounts.name")}
        value={edits.name ?? provider.name}
        readOnly={readOnly}
        autoCapitalize="words"
        onChange={(value) => edit({ name: value })}
        error={fieldError("name", t("accounts.name.invalid"))}
      />
      <TextField
        label={t("accounts.binaryPath")}
        value={edits.binaryPath ?? setup.binaryPath ?? ""}
        placeholder={t("accounts.binaryPath.placeholder")}
        hint={t("accounts.binaryPath.hint")}
        readOnly={readOnly}
        autoCapitalize="none"
        onChange={(value) => edit({ binaryPath: value })}
        error={fieldError("binaryPath", t("accounts.binaryPath.invalid"))}
      />
      <TextField
        label={t("accounts.launchArguments")}
        value={edits.launchArguments ?? setup.launchArguments}
        hint={t("accounts.launchArguments.hint")}
        readOnly={readOnly}
        autoCapitalize="none"
        onChange={(value) => edit({ launchArguments: value })}
        error={fieldError("launchArguments", t("accounts.launchArguments.invalid"))}
      />
      {setup.customModels !== undefined && (
        <TextField
          label={t("accounts.customModels")}
          value={(edits.customModels ?? setup.customModels).join("\n")}
          placeholder={t("accounts.customModels.placeholder")}
          hint={t("accounts.customModels.hint")}
          readOnly={readOnly}
          multiline
          autoCapitalize="none"
          autoCorrect={false}
          onChange={(value) => edit({ customModels: value.split("\n") })}
          error={fieldError("customModels", t("accounts.customModels.invalid"))}
        />
      )}
      <View className="gap-1">
        <Text className="text-sm text-foreground">{t("accounts.home")}</Text>
        <Text selectable className="text-sm text-muted-foreground">
          {setup.home}
        </Text>
        <Text className="text-xs text-muted-foreground">{t("accounts.home.hint")}</Text>
      </View>
      {patch._tag === "changes" && patch.rebuild && (
        <Text className="text-sm text-muted-foreground">{t("accounts.restarts")}</Text>
      )}
      <Problem>
        {saving === "failed"
          ? t("accounts.saveFailed")
          : removeFailed
            ? t("accounts.remove.failed")
            : null}
      </Problem>
      <View className="flex-row flex-wrap justify-end gap-2">
        {setup.added && (
          <DeleteButton
            label={t("accounts.remove")}
            title={t("accounts.remove.title", { name })}
            body={t("accounts.remove.body")}
            cancel={t("editBot.cancel")}
            disabled={offline}
            onDelete={() =>
              client.removeAccount(provider.id).then((result) => {
                if (result._tag !== "done") return setRemoveFailed(true);
                // Its page may have closed already, as the accounts were read without it.
                if (navigation.isFocused()) leave(navigation.goBack);
              })
            }
          />
        )}
        <Button
          variant="primary"
          label={saving === "asking" ? t("accounts.saving") : t("accounts.save")}
          disabled={patch._tag !== "changes" || offline}
          held={saving === "asking"}
          onPress={() => {
            if (patch._tag !== "changes") return;
            setSaving("asking");
            void client.setUpAccount(provider.id, patch.changes).then((result) => {
              if (result._tag === "done") {
                setEdits(noAccountEdits);
                setSaving("idle");
              } else {
                setSaving("failed");
                notSaved();
              }
            });
          }}
        />
      </View>
    </View>
  );
}

/**
 * Add account, which asks whose: another Claude or another ChatGPT account,
 * each signed in on its own. Its first name is the AI's, numbered.
 */
function AddAccount({ engine }: { readonly engine: EngineStatus }) {
  const { t } = useI18n();
  const client = useJ3Client();
  const connected = useConnection()._tag === "connected";
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState<Asking>("idle");
  return (
    <View className="gap-1">
      <View className="flex-row">
        <Button
          variant="secondary"
          label={t("accounts.add")}
          disabled={!connected}
          held={adding === "asking"}
          onPress={() => setOpen(true)}
        />
      </View>
      <Problem>{adding === "failed" ? t("accounts.add.failed") : null}</Problem>
      <Sheet open={open} title={t("accounts.add")} onClose={() => setOpen(false)}>
        <View className="gap-2">
          <Text className="text-sm text-muted-foreground">{t("accounts.add.hint")}</Text>
          {harnesses.map((harness) => (
            <Button
              key={harness}
              variant="outline"
              label={t(addWords[harness].label)}
              onPress={() => {
                setOpen(false);
                setAdding("asking");
                const name = newAccountName(engine, harness, t(addWords[harness].base));
                void client
                  .addAccount(harness, name)
                  .then((result) => setAdding(result._tag === "done" ? "idle" : "failed"));
              }}
            />
          ))}
        </View>
      </Sheet>
    </View>
  );
}
