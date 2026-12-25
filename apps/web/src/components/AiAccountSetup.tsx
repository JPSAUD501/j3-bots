// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type AccountEdits,
  type AccountField,
  accountPatch,
  addedVariable,
  keptVariables,
  typedVariableValue,
  newAccountName,
  noAccountEdits,
  type SetUpAccount,
  setUpAccounts,
  type VariableEdit,
} from "@j3-bots/client-runtime/presentation";
import { useAiAccountModel } from "@j3-bots/client-runtime/react";
import type { SettingsPlace } from "@j3-bots/client-runtime/settings";
import { aiAccountName } from "@j3-bots/client-runtime/wording";
import { type EngineStatus, type SignInHarness } from "@j3-bots/contracts";
import { PlusIcon, XIcon } from "lucide-react";
import { type ReactNode, use, useId, useState } from "react";
import { useI18n } from "../app/context";
import { AiAccountRow, type WebAiConnect } from "./AiConnect";
import type { ProviderActions } from "./ProviderFix";
import { useAskedSwitch } from "./settings/asked";
import { NotSaved } from "./settings/notSaved";
import { PlaceLink } from "./settings/rows";
import { Button } from "./ui/button";
import { ConfirmDialog } from "./ui/confirm";
import { lineField, textField } from "./ui/field";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "./ui/menu";
import { Switch } from "./ui/switch";
import { Icon } from "./ui/icon";

// The AI accounts of a server that lets the operator set each one up: every Claude Code and Codex account, one row
// each, with the sign-in that row has always had, and Add account. A page of
// its own holds what they set up of one: whether bots use it, its name, the
// program it runs, its launch options, where it keeps its sign-in, the
// environment variables it runs with and the models added to it by id; and
// Remove, for an account the operator added.

type Asking = "idle" | "asking" | "failed";

const harnesses: ReadonlyArray<SignInHarness> = ["claude-code", "codex"];

/**
 * Every account the operator set up, in the server's order, and Add
 * account below them. `version` is what a connected account shows of the
 * program it runs, as Settings always showed it.
 */
export function SetUpAccountList({
  ai,
  engine,
  actions,
  stale,
  version,
  onOpen,
}: {
  readonly ai: WebAiConnect;
  readonly engine: EngineStatus;
  readonly actions: ProviderActions;
  readonly stale: boolean;
  readonly version: (entry: SetUpAccount) => ReactNode;
  readonly onOpen: (place: SettingsPlace) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="flex w-full flex-col gap-2">
      <ul aria-label={t("ai.choice.label")} className="flex w-full flex-col gap-2">
        {setUpAccounts(engine).map((entry) => (
          <SetUpAccountRow
            key={entry.provider.id}
            ai={ai}
            entry={entry}
            actions={actions}
            stale={stale}
            onOpen={onOpen}
          >
            {version(entry)}
          </SetUpAccountRow>
        ))}
      </ul>
      {!stale && <AddAccount engine={engine} actions={actions} />}
    </div>
  );
}

/**
 * One account the operator set up: its sign-in row, and under it the way to
 * what they set up of it. One that is off is turned on right here, where the
 * words about a bot that waits for it send them; the switch then stays until
 * they leave, as the way back.
 */
function SetUpAccountRow({
  ai,
  entry,
  actions,
  stale,
  onOpen,
  children,
}: {
  readonly ai: WebAiConnect;
  readonly entry: SetUpAccount;
  readonly actions: ProviderActions;
  readonly stale: boolean;
  readonly onOpen: (place: SettingsPlace) => void;
  readonly children?: ReactNode;
}) {
  const { t } = useI18n();
  const model = useAiAccountModel(entry.account, ai.input);
  const name = aiAccountName(ai.engine, entry.account);
  const off = !entry.setup.enabled;
  const [wasOff, setWasOff] = useState(off);
  if (off && !wasOff) setWasOff(true);
  return (
    <AiAccountRow
      ai={ai}
      model={model}
      paths
      stale={stale}
      setup={
        <>
          {wasOff && (
            <AccountSwitch
              entry={entry}
              name={name}
              readOnly={stale}
              actions={actions}
              underStatus
            />
          )}
          <PlaceLink
            to={{
              page: "accounts",
              sub: { _tag: "account", providerId: entry.provider.id },
            }}
            label={t("accounts.options", { name })}
            onOpen={onOpen}
          />
        </>
      }
    >
      {children}
    </AiAccountRow>
  );
}

/**
 * What the operator sets up of one account: whether bots use it, and its
 * form. While the server is out of reach, or the engine is not running, it
 * stays, with what was typed, and changes nothing (`readOnly`).
 */
export function AccountSetup({
  entry,
  name,
  readOnly = false,
  actions,
  defaultEdits = noAccountEdits,
}: {
  readonly entry: SetUpAccount;
  /** What the operator calls the account (`aiAccountName`). */
  readonly name: string;
  readonly readOnly?: boolean;
  readonly actions: ProviderActions;
  /** Edits already typed, as the gallery shows the form. */
  readonly defaultEdits?: AccountEdits;
}) {
  return (
    <div className="flex flex-col gap-8">
      <AccountSwitch entry={entry} name={name} readOnly={readOnly} actions={actions} />
      <AccountForm
        entry={entry}
        name={name}
        offline={readOnly}
        actions={actions}
        defaultEdits={defaultEdits}
      />
    </div>
  );
}

/**
 * Whether bots use the account, and what turning it off does, or did.
 * `underStatus`: under the account's own line, which says when it is off.
 */
function AccountSwitch({
  entry: { provider, setup },
  name,
  readOnly,
  actions,
  underStatus = false,
}: {
  readonly entry: SetUpAccount;
  readonly name: string;
  readonly readOnly: boolean;
  readonly actions: ProviderActions;
  readonly underStatus?: boolean;
}) {
  const { t } = useI18n();
  const switchId = useId();
  const hintId = useId();
  const use = useAskedSwitch(setup.enabled, (enabled) =>
    actions.setUpAccount(provider.id, { enabled }).then((took) => (took ? enabled : null)),
  );
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-start gap-4">
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <label htmlFor={switchId} className="text-sm">
            {t("accounts.use", { name })}
          </label>
          {(use.checked || !underStatus) && (
            <span id={hintId} className="text-2xs text-pretty text-muted-foreground">
              {t(use.checked ? "accounts.on" : "accounts.off")}
            </span>
          )}
        </span>
        <Switch
          id={switchId}
          checked={use.checked}
          readOnly={readOnly || use.readOnly}
          aria-describedby={hintId}
          onCheckedChange={use.onChange}
        />
      </div>
      <p role="status" className="text-xs text-blocked empty:sr-only">
        {use.problem}
      </p>
    </div>
  );
}

/**
 * An account's name, the program it runs and its launch options, which Save
 * sends only once they are what the server takes, saying first when saving
 * restarts the account; where it keeps its sign-in, which J3 Bots chooses;
 * and Remove, for an account the operator added.
 */
function AccountForm({
  entry,
  name,
  offline,
  actions,
  defaultEdits,
}: {
  readonly entry: SetUpAccount;
  readonly name: string;
  /** The server is out of reach, or the engine is not running: nothing here can be saved, or typed. */
  readonly offline: boolean;
  readonly actions: ProviderActions;
  readonly defaultEdits: AccountEdits;
}) {
  const { t } = useI18n();
  const notSaved = use(NotSaved);
  const { provider, setup } = entry;
  const ids = {
    name: useId(),
    binaryPath: useId(),
    binaryPathHint: useId(),
    launchArguments: useId(),
    launchArgumentsHint: useId(),
    home: useId(),
    variablesHint: useId(),
    customModels: useId(),
    customModelsHint: useId(),
    errors: {
      name: useId(),
      binaryPath: useId(),
      launchArguments: useId(),
      variables: useId(),
      customModels: useId(),
    },
  };
  const [edits, setEdits] = useState(defaultEdits);
  const [saving, setSaving] = useState<Asking>("idle");
  const [removing, setRemoving] = useState(false);
  const [removal, setRemoval] = useState<Asking>("idle");
  const patch = accountPatch(provider.name, setup, edits);
  const readOnly = offline || saving === "asking";
  const invalid = (field: AccountField) => patch._tag === "invalid" && patch.fields.has(field);
  const edit = (change: Partial<AccountEdits>) => {
    setEdits((current) => ({ ...current, ...change }));
    if (saving === "failed") setSaving("idle");
  };
  const fieldProps = (field: AccountField, hint: string | null) => ({
    "aria-invalid": invalid(field) || undefined,
    "aria-describedby":
      [hint, invalid(field) ? ids.errors[field] : null].filter((id) => id !== null).join(" ") ||
      undefined,
    readOnly,
  });
  const errorText = (field: AccountField, text: string) =>
    invalid(field) ? (
      <p id={ids.errors[field]} className="text-xs text-blocked">
        {text}
      </p>
    ) : null;
  const save = () => {
    if (patch._tag !== "changes" || readOnly) return;
    setSaving("asking");
    void actions.setUpAccount(provider.id, patch.changes).then((took) => {
      setSaving(took ? "idle" : "failed");
      if (took) setEdits(noAccountEdits);
      else notSaved();
    });
  };
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <div className="flex flex-col gap-1">
        <label htmlFor={ids.name} className="text-xs">
          {t("accounts.name")}
        </label>
        <input
          id={ids.name}
          value={edits.name ?? provider.name}
          autoComplete="off"
          onChange={(event) => edit({ name: event.currentTarget.value })}
          className={lineField}
          {...fieldProps("name", null)}
        />
        {errorText("name", t("accounts.name.invalid"))}
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={ids.binaryPath} className="text-xs">
          {t("accounts.binaryPath")}
        </label>
        <input
          id={ids.binaryPath}
          value={edits.binaryPath ?? setup.binaryPath ?? ""}
          autoComplete="off"
          spellCheck={false}
          placeholder={t("accounts.binaryPath.placeholder")}
          onChange={(event) => edit({ binaryPath: event.currentTarget.value })}
          className={`${lineField} font-mono`}
          {...fieldProps("binaryPath", ids.binaryPathHint)}
        />
        <p id={ids.binaryPathHint} className="text-2xs text-muted-foreground">
          {t("accounts.binaryPath.hint")}
        </p>
        {errorText("binaryPath", t("accounts.binaryPath.invalid"))}
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={ids.launchArguments} className="text-xs">
          {t("accounts.launchArguments")}
        </label>
        <input
          id={ids.launchArguments}
          value={edits.launchArguments ?? setup.launchArguments}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => edit({ launchArguments: event.currentTarget.value })}
          className={`${lineField} font-mono`}
          {...fieldProps("launchArguments", ids.launchArgumentsHint)}
        />
        <p id={ids.launchArgumentsHint} className="text-2xs text-muted-foreground">
          {t("accounts.launchArguments.hint")}
        </p>
        {errorText("launchArguments", t("accounts.launchArguments.invalid"))}
      </div>
      <div className="flex flex-col gap-1">
        <p id={ids.home} className="text-xs">
          {t("accounts.home")}
        </p>
        <p
          aria-labelledby={ids.home}
          className="font-mono text-xs break-all text-muted-foreground select-text"
        >
          {setup.home}
        </p>
        <p className="text-xs text-muted-foreground">{t("accounts.home.hint")}</p>
      </div>
      {setup.variables !== undefined && (
        <VariablesField
          variables={edits.variables ?? keptVariables(setup)}
          readOnly={readOnly}
          hintId={ids.variablesHint}
          error={errorText("variables", t("accounts.variables.invalid"))}
          errorId={invalid("variables") ? ids.errors.variables : null}
          onChange={(variables) => edit({ variables })}
        />
      )}
      {setup.customModels !== undefined && (
        <div className="flex flex-col gap-1">
          <label htmlFor={ids.customModels} className="text-xs">
            {t("accounts.customModels")}
          </label>
          <textarea
            id={ids.customModels}
            rows={3}
            value={(edits.customModels ?? setup.customModels).join("\n")}
            autoComplete="off"
            spellCheck={false}
            placeholder={t("accounts.customModels.placeholder")}
            onChange={(event) => edit({ customModels: event.currentTarget.value.split("\n") })}
            className={`${textField} min-h-20 py-2 font-mono`}
            {...fieldProps("customModels", ids.customModelsHint)}
          />
          <p id={ids.customModelsHint} className="text-2xs text-muted-foreground">
            {t("accounts.customModels.hint")}
          </p>
          {errorText("customModels", t("accounts.customModels.invalid"))}
        </div>
      )}
      {patch._tag === "changes" && patch.rebuild && (
        <p role="status" className="text-xs text-pretty text-waiting">
          {t("accounts.restarts")}
        </p>
      )}
      {saving === "failed" && (
        <p role="alert" className="text-xs text-blocked">
          {t("accounts.saveFailed")}
        </p>
      )}
      {removal === "failed" && (
        <p role="alert" className="text-xs text-blocked">
          {t("accounts.remove.failed")}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {setup.added && (
          <Button
            variant="destructive-outline"
            size="sm"
            disabled={offline || removal === "asking"}
            onClick={() => setRemoving(true)}
          >
            {t("accounts.remove")}
          </Button>
        )}
        <Button
          type="submit"
          size="sm"
          variant="primary"
          className="ms-auto"
          aria-disabled={patch._tag !== "changes" || readOnly}
        >
          {saving === "asking" ? t("accounts.saving") : t("accounts.save")}
        </Button>
      </div>
      <ConfirmDialog
        open={removing}
        onOpenChange={setRemoving}
        title={t("accounts.remove.title", { name })}
        body={t("accounts.remove.body")}
        cancel={t("ai.cancel")}
        confirm={t("accounts.remove.confirm")}
        onConfirm={() => {
          setRemoval("asking");
          void actions.removeAccount(provider.id).then((took) => {
            setRemoval(took ? "idle" : "failed");
            if (!took) notSaved();
          });
        }}
      />
    </form>
  );
}

/**
 * The environment variables an account runs with, one row each: its name,
 * and its value, which the server never sends back, so a saved one shows
 * empty with "Saved" in it until the operator types a new one. Add and
 * remove change the list; Save sends it whole.
 */
function VariablesField({
  variables,
  readOnly,
  hintId,
  error,
  errorId,
  onChange,
}: {
  readonly variables: ReadonlyArray<VariableEdit>;
  readonly readOnly: boolean;
  readonly hintId: string;
  readonly error: ReactNode;
  readonly errorId: string | null;
  readonly onChange: (variables: ReadonlyArray<VariableEdit>) => void;
}) {
  const { t } = useI18n();
  const labelId = useId();
  const describedBy = [hintId, errorId].filter((id) => id !== null).join(" ");
  const change = (next: VariableEdit) =>
    onChange(variables.map((variable) => (variable.row === next.row ? next : variable)));
  return (
    <div role="group" aria-labelledby={labelId} className="flex flex-col gap-1.5">
      <p id={labelId} className="text-xs">
        {t("accounts.variables")}
      </p>
      {variables.length > 0 && (
        <ul className="flex flex-col gap-1.5">
          {variables.map((variable) => (
            <li key={variable.row} className="flex items-center gap-1.5">
              <input
                value={variable.name}
                aria-label={t("accounts.variables.name")}
                aria-describedby={describedBy}
                autoComplete="off"
                spellCheck={false}
                placeholder="API_BASE_URL"
                readOnly={readOnly}
                onChange={(event) => change({ ...variable, name: event.currentTarget.value })}
                className={`${lineField} min-w-0 flex-1 font-mono`}
              />
              <input
                type="password"
                value={variable.value ?? ""}
                aria-label={t("accounts.variables.value", { name: variable.name })}
                aria-describedby={describedBy}
                autoComplete="new-password"
                spellCheck={false}
                placeholder={variable.value === null ? t("accounts.variables.saved") : ""}
                readOnly={readOnly}
                onChange={(event) =>
                  change(typedVariableValue(variable, event.currentTarget.value))
                }
                className={`${lineField} min-w-0 flex-1 font-mono`}
              />
              <Button
                variant="ghost-muted"
                size="icon-sm"
                aria-label={t("accounts.variables.remove", { name: variable.name })}
                disabled={readOnly}
                onClick={() => onChange(variables.filter(({ row }) => row !== variable.row))}
              >
                <Icon icon={XIcon} />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Button
        variant="outline"
        size="sm"
        className="self-start"
        disabled={readOnly}
        onClick={() => onChange([...variables, addedVariable(variables)])}
      >
        <Icon icon={PlusIcon} size="sm" />
        {t("accounts.variables.add")}
      </Button>
      <p id={hintId} className="text-2xs text-pretty text-muted-foreground">
        {t("accounts.variables.hint")}
      </p>
      {error}
    </div>
  );
}

/** Another Claude or ChatGPT account, which then signs in on its own row. */
function AddAccount({
  engine,
  actions,
}: {
  readonly engine: EngineStatus;
  readonly actions: ProviderActions;
}) {
  const { t } = useI18n();
  const [adding, setAdding] = useState<Asking>("idle");
  const add = (harness: SignInHarness) => {
    setAdding("asking");
    const base =
      harness === "claude-code" ? t("accounts.add.name.claude-code") : t("accounts.add.name.codex");
    void actions
      .addAccount(harness, newAccountName(engine, harness, base))
      .then((took) => setAdding(took ? "idle" : "failed"));
  };
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <Menu>
          <MenuTrigger disabled={adding === "asking"} render={<Button size="sm" />}>
            <Icon icon={PlusIcon} size="sm" />
            {t("accounts.add")}
          </MenuTrigger>
          <MenuPopup side="bottom">
            {harnesses.map((harness) => (
              <MenuItem key={harness} onClick={() => add(harness)}>
                {harness === "claude-code"
                  ? t("accounts.add.claude-code")
                  : t("accounts.add.codex")}
              </MenuItem>
            ))}
          </MenuPopup>
        </Menu>
        <p className="min-w-0 flex-1 text-xs text-pretty text-muted-foreground">
          {t("accounts.add.hint")}
        </p>
      </div>
      {adding === "failed" && (
        <p role="alert" className="text-xs text-blocked">
          {t("accounts.add.failed")}
        </p>
      )}
    </div>
  );
}
