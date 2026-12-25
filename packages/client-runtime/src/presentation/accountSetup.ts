// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type EngineStatus,
  Label,
  LaunchArguments,
  MAX_CUSTOM_MODELS,
  MAX_PROVIDER_VARIABLES,
  ModelId,
  ProviderPath,
  type ProviderSetup,
  type ProviderStatus,
  type ProviderVariableChange,
  ProviderVariableName,
  ProviderVariableValue,
} from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { AccountChanges } from "../stores/EngineStatus.ts";
import type { SignInAccount } from "../stores/ProviderSetup.ts";
import type { AiAccount } from "./aiAccount.ts";

// Settings → AI accounts on a server that lets the operator set each AI account up
// (decisions 0108 and 0122): every Claude Code and Codex account, its switch,
// its name, and under Advanced the executable, the launch arguments, the
// folder it keeps the sign-in in, the environment variables its harness runs
// with and the models added to it by id.

/** One account in Settings, with what the operator can set up of it. */
export interface SetUpAccount {
  readonly account: SignInAccount;
  readonly provider: ProviderStatus;
  readonly setup: ProviderSetup;
}

/**
 * Whether the server lets the operator add and set up accounts: it reports
 * what each can be set up with. An older server does not, and a client then
 * offers none of it.
 */
export const canSetUpAccounts = (engine: EngineStatus | null): boolean =>
  engine?.providers.some((provider) => provider.setup !== undefined) === true;

/** The accounts the operator set up, in the server's order: each harness's first, then those added. */
export const setUpAccounts = (engine: EngineStatus | null): ReadonlyArray<SetUpAccount> =>
  (engine?.providers ?? []).flatMap((provider) => {
    const { setup, harness } = provider;
    if (setup === undefined || harness === "other") return [];
    return [{ account: { harness, providerId: provider.id }, provider, setup }];
  });

/**
 * One environment variable as the form holds it: its name, and the value
 * typed for it, or null to keep the one the server has, which no client is
 * ever sent.
 */
export interface VariableEdit {
  /** Tells the rows apart while their names are typed. */
  readonly row: number;
  /** Whether the server had a value for the row as the form first showed it. */
  readonly saved: boolean;
  readonly name: string;
  readonly value: string | null;
}

/** What the operator typed in an account's form; null for a field they left alone. */
export interface AccountEdits {
  readonly name: string | null;
  /** The executable's path; empty for J3 Bots' own copy or the one on the server's `PATH`. */
  readonly binaryPath: string | null;
  readonly launchArguments: string | null;
  /** The variables as edited, in order, the whole list. */
  readonly variables: ReadonlyArray<VariableEdit> | null;
  /** The models added by id as edited, in order, the whole list; blanks are dropped. */
  readonly customModels: ReadonlyArray<string> | null;
}

export const noAccountEdits: AccountEdits = {
  name: null,
  binaryPath: null,
  launchArguments: null,
  variables: null,
  customModels: null,
};

export type AccountField = "name" | "binaryPath" | "launchArguments" | "variables" | "customModels";

/** The variables `setup` has, as the form first shows them: each kept. */
export const keptVariables = (setup: ProviderSetup): ReadonlyArray<VariableEdit> =>
  (setup.variables ?? []).map((name, row) => ({ row, saved: true, name, value: null }));

/** A new, empty row after `variables`. */
export const addedVariable = (variables: ReadonlyArray<VariableEdit>): VariableEdit => ({
  row: variables.reduce((next, { row }) => Math.max(next, row + 1), 0),
  saved: false,
  name: "",
  value: "",
});

/**
 * The row once `typed` is its value: emptied again, a row that began saved
 * keeps the server's value, as it showed before anything was typed.
 */
export const typedVariableValue = (variable: VariableEdit, typed: string): VariableEdit => ({
  ...variable,
  value: typed === "" && variable.saved ? null : typed,
});

/**
 * What saving an account's form would send:
 * - `unchanged`: nothing differs from the account;
 * - `invalid`: a field the server would refuse: an empty or too long name,
 *   a path that is not absolute or too long, arguments on more than a line;
 * - `changes`, and whether they `rebuild` the account, which ends what its
 *   bots run there: anything but its name.
 */
export type AccountPatch =
  | { readonly _tag: "unchanged" }
  | { readonly _tag: "invalid"; readonly fields: ReadonlySet<AccountField> }
  | { readonly _tag: "changes"; readonly changes: AccountChanges; readonly rebuild: boolean };

const decodeName = Schema.decodeUnknownOption(Label);
const decodePath = Schema.decodeUnknownOption(ProviderPath);
const decodeArguments = Schema.decodeUnknownOption(LaunchArguments);
const decodeVariableName = Schema.decodeUnknownOption(ProviderVariableName);
const decodeVariableValue = Schema.decodeUnknownOption(ProviderVariableValue);
const decodeModel = Schema.decodeUnknownOption(ModelId);

/**
 * The variables as `engine.setUpProvider` takes them, or none when one would
 * be refused: a name that is no variable's or is there twice, a value
 * empty or too long, or a value kept for a name the account does not have.
 */
const variableChanges = (
  setup: ProviderSetup,
  edits: ReadonlyArray<VariableEdit>,
): Option.Option<ReadonlyArray<ProviderVariableChange>> => {
  if (edits.length > MAX_PROVIDER_VARIABLES) return Option.none();
  const known = new Set<string>(setup.variables ?? []);
  const seen = new Set<string>();
  const changes: Array<ProviderVariableChange> = [];
  for (const edit of edits) {
    // A row added and left blank is no variable.
    if (edit.name.trim() === "" && (edit.value ?? "") === "") continue;
    const name = decodeVariableName(edit.name.trim());
    if (Option.isNone(name) || seen.has(name.value)) return Option.none();
    seen.add(name.value);
    if (edit.value === null) {
      if (!known.has(name.value)) return Option.none();
      changes.push({ name: name.value, value: null });
      continue;
    }
    const value = decodeVariableValue(Redacted.make(edit.value));
    if (Option.isNone(value)) return Option.none();
    changes.push({ name: name.value, value: value.value });
  }
  return Option.some(changes);
};

/** Whether `changes` leave the variables as `setup` has them: the same names, in order, each kept. */
const sameVariables = (setup: ProviderSetup, changes: ReadonlyArray<ProviderVariableChange>) => {
  const names = setup.variables ?? [];
  return (
    changes.length === names.length &&
    changes.every((change, index) => change.value === null && change.name === names[index])
  );
};

/** The models typed, trimmed, blanks dropped and each once; none when one is no model id. */
const modelChanges = (edits: ReadonlyArray<string>): Option.Option<ReadonlyArray<ModelId>> => {
  const models: Array<ModelId> = [];
  for (const edit of edits) {
    const trimmed = edit.trim();
    if (trimmed === "") continue;
    const model = decodeModel(trimmed);
    if (Option.isNone(model)) return Option.none();
    if (!models.includes(model.value)) models.push(model.value);
  }
  return models.length > MAX_CUSTOM_MODELS ? Option.none() : Option.some(models);
};

/** An absolute path on a Unix-like system, or on Windows, by a drive or a share. */
const isAbsolute = (path: string): boolean => /^(\/|[A-Za-z]:[\\/]|\\\\)/u.test(path);

/** The fields the operator changed from `setup` and `name`, trimmed, and only those. */
export function accountPatch(
  name: string,
  setup: ProviderSetup,
  edits: AccountEdits,
): AccountPatch {
  const invalid = new Set<AccountField>();
  const changes: { -readonly [K in keyof AccountChanges]: AccountChanges[K] } = {};
  if (edits.name !== null && edits.name.trim() !== name) {
    const decoded = decodeName(edits.name.trim());
    if (Option.isNone(decoded)) invalid.add("name");
    else changes.name = decoded.value;
  }
  if (edits.binaryPath !== null) {
    const trimmed = edits.binaryPath.trim();
    if (trimmed === "") {
      if (setup.binaryPath !== null) changes.binaryPath = null;
    } else if (trimmed !== setup.binaryPath) {
      const decoded = decodePath(trimmed);
      if (Option.isNone(decoded) || !isAbsolute(trimmed)) invalid.add("binaryPath");
      else changes.binaryPath = decoded.value;
    }
  }
  if (edits.launchArguments !== null) {
    const trimmed = edits.launchArguments.trim();
    if (trimmed !== setup.launchArguments) {
      const decoded = decodeArguments(trimmed);
      if (Option.isNone(decoded)) invalid.add("launchArguments");
      else changes.launchArguments = decoded.value;
    }
  }
  if (edits.variables !== null) {
    const variables = variableChanges(setup, edits.variables);
    if (Option.isNone(variables)) invalid.add("variables");
    else if (!sameVariables(setup, variables.value)) changes.variables = variables.value;
  }
  if (edits.customModels !== null) {
    const models = modelChanges(edits.customModels);
    const current = setup.customModels ?? [];
    if (Option.isNone(models)) invalid.add("customModels");
    else if (
      models.value.length !== current.length ||
      models.value.some((model, index) => model !== current[index])
    ) {
      changes.customModels = models.value;
    }
  }
  if (invalid.size > 0) return { _tag: "invalid", fields: invalid };
  if (Object.keys(changes).length === 0) return { _tag: "unchanged" };
  return {
    _tag: "changes",
    changes,
    rebuild:
      changes.binaryPath !== undefined ||
      changes.launchArguments !== undefined ||
      changes.variables !== undefined ||
      changes.customModels !== undefined,
  };
}

/** The name an account of `harness` is first given, numbered past the ones there are. */
export function newAccountName(
  engine: EngineStatus | null,
  harness: AiAccount,
  base: string,
): string {
  const taken = new Set(
    setUpAccounts(engine)
      .filter(({ account }) => account.harness === harness)
      .map(({ provider }) => provider.name),
  );
  for (let number = taken.size + 1; ; number++) {
    const name = `${base} ${number}`;
    if (!taken.has(name)) return name;
  }
}

/**
 * When the engine last checked the accounts the operator set up: the latest
 * of their checks. Null before any, and from a server that does not report
 * when it checked, which a client then offers no check of all for.
 */
export const accountsCheckedAt = (engine: EngineStatus | null): DateTime.Utc | null =>
  setUpAccounts(engine).reduce<DateTime.Utc | null>((latest, { provider }) => {
    const at = provider.checkedAt;
    if (at === undefined) return latest;
    return latest === null || DateTime.isGreaterThan(at, latest) ? at : latest;
  }, null);
