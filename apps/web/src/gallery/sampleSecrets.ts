// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Secrets that answer in memory, for the gallery and the sample team: the
 * client runtime's `SecretsHandle`, with nothing sealed and nothing sent.
 * Development only.
 */
import {
  Cell,
  type NewSecret,
  type SecretsFailure,
  type SecretsHandle,
  type SecretsResult,
  type SecretsView,
} from "@j3-bots/client-runtime";
import {
  type AddressFields,
  type CardFields,
  type CheckupReport,
  Conflict,
  DeviceId,
  type EntryId,
  Invalid,
  type LoginMatch,
  NotFound,
  type Secret,
  type SecretChanges,
  type SecretField,
  SecretId,
  type SecretKind,
  SecretName,
  type SecretsState,
} from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";
import * as Redacted from "effect/Redacted";
import { useState, useSyncExternalStore } from "react";
import type { SecretsAccess, SecretsIntents } from "../components/secrets/parts";
import { writeClipboard } from "../lib/clipboard";

/** A secret's values, as the sample keeps them in the clear. */
export type SampleValues =
  | {
      readonly _tag: "login";
      readonly username: string;
      readonly password: string;
      readonly totp: string | null;
    }
  | { readonly _tag: "value"; readonly value: string }
  | { readonly _tag: "address"; readonly address: AddressFields }
  | { readonly _tag: "card"; readonly card: CardFields };

interface Options {
  readonly state: SecretsState;
  readonly secrets?: ReadonlyArray<readonly [Secret, SampleValues]>;
  /** A bot's ask answered, for the sample to close its card. */
  readonly onSaved?: (request: EntryId) => void;
  readonly now: () => DateTime.Utc;
  /** The server is out of reach: the secrets are as last heard. */
  readonly stale?: boolean;
}

/** Passwords the sample's Password Checkup finds in a breach. */
const SAMPLE_BREACH: ReadonlyArray<string> = ["correct-staple-42"];

const done = <A>(value: A): Promise<SecretsResult<A>> => Promise.resolve({ _tag: "done", value });
const failed = (failure: SecretsFailure): Promise<SecretsResult<never>> =>
  Promise.resolve({ _tag: "failed", failure });
const refused = (error: Conflict | Invalid | NotFound) => failed({ _tag: "refused", error });
const gone = () => refused(new NotFound({ resource: "secret" }));

/** Roughly what the server takes as a one-time code key: base32, or an `otpauth://totp/` address. */
const looksLikeTotp = (typed: string) =>
  /^otpauth:\/\/totp\//i.test(typed) || /^[a-z2-7=\s]{16,}$/i.test(typed);

const kindOf = (values: SampleValues, current: SecretKind): SecretKind =>
  values._tag === "login" && current._tag === "login"
    ? { ...current, hasTotp: values.totp !== null }
    : current;

/** The values of a secret after `changes`; null when they are for another kind of secret. */
const changedValues = (values: SampleValues, changes: SecretChanges): SampleValues | null => {
  const read = (value: Redacted.Redacted<string> | undefined, kept: string) =>
    value === undefined ? kept : Redacted.value(value);
  const forLogin = [changes.origins, changes.username, changes.password, changes.totp];
  const forLoginChanged = forLogin.some((change) => change !== undefined);
  if (values._tag === "value") {
    if (forLoginChanged || changes.address !== undefined || changes.card !== undefined) return null;
    return { _tag: "value", value: read(changes.value, values.value) };
  }
  if (values._tag === "address") {
    if (forLoginChanged || changes.value !== undefined || changes.card !== undefined) return null;
    return {
      _tag: "address",
      address: changes.address === undefined ? values.address : Redacted.value(changes.address),
    };
  }
  if (values._tag === "card") {
    if (forLoginChanged || changes.value !== undefined || changes.address !== undefined)
      return null;
    return {
      _tag: "card",
      card: changes.card === undefined ? values.card : Redacted.value(changes.card),
    };
  }
  if (changes.value !== undefined || changes.address !== undefined || changes.card !== undefined)
    return null;
  return {
    _tag: "login",
    username: read(changes.username, values.username),
    password: read(changes.password, values.password),
    totp:
      changes.totp === undefined
        ? values.totp
        : changes.totp === null
          ? null
          : Redacted.value(changes.totp),
  };
};

export function sampleSecrets({
  state,
  secrets = [],
  onSaved,
  now,
  stale = false,
}: Options): SecretsHandle {
  let current: SecretsState = state;
  let revision = 0;
  let added = 0;
  const saved = new Map<SecretId, { secret: Secret; values: SampleValues }>(
    secrets.map(([secret, values]) => [secret.id, { secret, values }]),
  );
  const viewOf = (): SecretsView => ({
    _tag: "ready",
    status: { state: current, revision },
    secrets: current === "ready" ? [...saved.values()].map(({ secret }) => secret) : null,
    listFailure: null,
    stale,
  });
  const view = new Cell<SecretsView>(viewOf());
  const changed = () => {
    revision += 1;
    view.set(viewOf());
  };
  const unavailable = () =>
    current === "ready" ? null : refused(new Conflict({ reason: "secrets-unavailable" }));
  const taken = (name: string, except: SecretId | null) =>
    [...saved.values()].some(({ secret }) => secret.name === name && secret.id !== except);
  const replace = (id: SecretId, update: (secret: Secret) => Secret) => {
    const found = saved.get(id);
    if (found === undefined) return gone();
    const secret = update(found.secret);
    saved.set(id, { ...found, secret });
    changed();
    return done(secret);
  };
  /** Turns a switch of a secret, which answers only that it took. */
  const switched = (id: SecretId, update: (secret: Secret) => Secret) => {
    const closed = unavailable();
    if (closed !== null) return closed;
    return replace(id, update).then((result) =>
      result._tag === "done" ? done(undefined) : result,
    );
  };

  const store = ({ name, draft, access, forYou }: NewSecret): Secret => {
    added += 1;
    const at = now();
    const secret: Secret = {
      id: SecretId.make(`sec_sampleadded${String(added).padStart(6, "0")}`),
      name,
      kind:
        draft._tag === "login"
          ? { _tag: "login", origins: draft.origins, hasTotp: draft.totp !== null }
          : { _tag: draft._tag },
      access,
      forYou: draft._tag !== "value" && forYou === true,
      createdAt: at,
      updatedAt: at,
      lastUse: null,
      lastReveal: null,
    };
    const values = ((): SampleValues => {
      switch (draft._tag) {
        case "login":
          return {
            _tag: "login",
            username: Redacted.value(draft.username),
            password: Redacted.value(draft.password),
            totp: draft.totp === null ? null : Redacted.value(draft.totp),
          };
        case "value":
          return { _tag: "value", value: Redacted.value(draft.value) };
        case "address":
          return { _tag: "address", address: Redacted.value(draft.address) };
        case "card":
          return { _tag: "card", card: Redacted.value(draft.card) };
      }
    })();
    saved.set(secret.id, { secret, values });
    changed();
    return secret;
  };

  const sampleCheckup = (): CheckupReport => {
    const logins = [...saved.values()]
      .flatMap(({ secret, values }) =>
        secret.kind._tag === "login" && values._tag === "login"
          ? [{ id: secret.id, name: secret.name, origins: secret.kind.origins, ...values }]
          : [],
      )
      .toSorted((a, b) => a.name.localeCompare(b.name));
    return {
      logins: logins.map((login) => ({
        id: login.id,
        leak: { leaked: SAMPLE_BREACH.includes(login.password), checkedAt: now() },
        weak: login.password.length < 12,
        reused: logins.some(
          (other) =>
            other.id !== login.id &&
            other.password === login.password &&
            !other.origins.some((origin) => login.origins.includes(origin)),
        ),
      })),
    };
  };

  return {
    view,
    add: (secret, request) => {
      const closed = unavailable();
      if (closed !== null) return closed;
      if (taken(secret.name, null)) return refused(new Conflict({ reason: "secret-name-taken" }));
      const { draft } = secret;
      if (
        draft._tag === "login" &&
        draft.totp !== null &&
        !looksLikeTotp(Redacted.value(draft.totp))
      ) {
        return refused(new Invalid({ reason: "totp" }));
      }
      const stored = store(secret);
      if (request !== null) onSaved?.(request);
      return done(stored);
    },
    addFromAsk: ({ request, access, values }) => {
      const closed = unavailable();
      if (closed !== null) return closed;
      if (values.some(({ name }) => taken(name, null))) {
        return refused(new Conflict({ reason: "secret-name-taken" }));
      }
      const stored = values.map(({ name, value }) =>
        store({ name, draft: { _tag: "value", value }, access }),
      );
      onSaved?.(request);
      return done(stored);
    },
    update: (id, changes) => {
      const closed = unavailable();
      if (closed !== null) return closed;
      const found = saved.get(id);
      if (found === undefined) return gone();
      if (changes.name !== undefined && taken(changes.name, id)) {
        return refused(new Conflict({ reason: "secret-name-taken" }));
      }
      if (
        changes.totp !== undefined &&
        changes.totp !== null &&
        !looksLikeTotp(Redacted.value(changes.totp))
      ) {
        return refused(new Invalid({ reason: "totp" }));
      }
      const values = changedValues(found.values, changes);
      if (values === null) return refused(new Invalid({ reason: "secret-kind" }));
      saved.set(id, { secret: found.secret, values });
      return replace(id, (secret) => {
        const kind = kindOf(values, secret.kind);
        return {
          ...secret,
          ...(changes.name === undefined ? {} : { name: changes.name }),
          kind:
            kind._tag === "login" && changes.origins !== undefined
              ? { ...kind, origins: changes.origins }
              : kind,
          updatedAt: now(),
        };
      });
    },
    remove: (id) => {
      const closed = unavailable();
      if (closed !== null) return closed;
      if (!saved.delete(id)) return gone();
      changed();
      return done(undefined);
    },
    setAccess: (id, access) => switched(id, (secret) => ({ ...secret, access })),
    setForYou: (id, forYou) =>
      switched(id, (secret) => ({ ...secret, forYou: secret.kind._tag !== "value" && forYou })),
    reveal: (id, field: SecretField) => {
      const closed = unavailable();
      if (closed !== null) return closed;
      const values = saved.get(id)?.values;
      const value =
        values === undefined ||
        values._tag === "address" ||
        values._tag === "card" ||
        field === "address" ||
        field === "card"
          ? null
          : values._tag === "value"
            ? field === "value"
              ? values.value
              : null
            : field === "value"
              ? null
              : values[field];
      if (value === null) return gone();
      void replace(id, (secret) => ({
        ...secret,
        lastReveal: { at: now(), deviceId: DeviceId.make("sample-device"), field },
      }));
      return done(Redacted.make(value));
    },
    revealAddress: (id) => {
      const closed = unavailable();
      if (closed !== null) return closed;
      const values = saved.get(id)?.values;
      if (values?._tag !== "address") return gone();
      void replace(id, (secret) => ({
        ...secret,
        lastReveal: { at: now(), deviceId: DeviceId.make("sample-device"), field: "address" },
      }));
      return done(Redacted.make(values.address));
    },
    revealCard: (id) => {
      const closed = unavailable();
      if (closed !== null) return closed;
      const values = saved.get(id)?.values;
      if (values?._tag !== "card") return gone();
      void replace(id, (secret) => ({
        ...secret,
        lastReveal: { at: now(), deviceId: DeviceId.make("sample-device"), field: "card" },
      }));
      return done(Redacted.make(values.card));
    },
    totpPreview: (id) => {
      const closed = unavailable();
      if (closed !== null) return closed;
      const values = saved.get(id)?.values;
      if (values?._tag !== "login" || values.totp === null) return gone();
      const at = DateTime.toEpochMillis(now());
      const period = 30_000;
      return done({
        code: Redacted.make(String(Math.floor(at / period) % 1_000_000).padStart(6, "0")),
        validUntil: DateTime.makeUnsafe((Math.floor(at / period) + 1) * period),
      });
    },
    // As the server compares them: a saved login for the site with the user name, and its password.
    matchLogins: (logins) => {
      const closed = unavailable();
      if (closed !== null) return closed;
      const kept = [...saved.values()];
      return done(
        logins.map((login): LoginMatch => {
          const ofUser = kept.filter(
            ({ secret, values }) =>
              secret.kind._tag === "login" &&
              secret.kind.origins.includes(login.origin) &&
              values._tag === "login" &&
              values.username === Redacted.value(login.username),
          );
          const same = ofUser.find(
            ({ values }) =>
              values._tag === "login" && values.password === Redacted.value(login.password),
          );
          if (same !== undefined) return { _tag: "same", id: same.secret.id };
          const [other] = ofUser;
          return other === undefined ? { _tag: "new" } : { _tag: "changed", id: other.secret.id };
        }),
      );
    },
    // As the server reads them, roughly: a short password is weak, one of the sample's breach is
    // compromised, and one on logins that share no site is reused.
    checkup: () => unavailable() ?? done(sampleCheckup()),
    runCheckup: () => unavailable() ?? done(sampleCheckup()),
    // The sample has no desktop browser, so no tab to save a login from or fill one into.
    checkOffer: () => unavailable() ?? refused(new NotFound({ resource: "browser-tab" })),
    matchOffer: () => unavailable() ?? refused(new NotFound({ resource: "browser-tab" })),
    saveFromTab: () => unavailable() ?? refused(new NotFound({ resource: "browser-tab" })),
    accountsForTab: () => unavailable() ?? refused(new NotFound({ resource: "browser-tab" })),
    fillTab: () => unavailable() ?? refused(new NotFound({ resource: "browser-tab" })),
    signInTab: () => unavailable() ?? refused(new NotFound({ resource: "browser-tab" })),
    autofillForTab: () => unavailable() ?? refused(new NotFound({ resource: "browser-tab" })),
    fillFormTab: () => unavailable() ?? refused(new NotFound({ resource: "browser-tab" })),
    matchFormOffer: () => unavailable() ?? refused(new NotFound({ resource: "browser-tab" })),
    saveFormFromTab: () => unavailable() ?? refused(new NotFound({ resource: "browser-tab" })),
    importAddresses: (addresses) => {
      const closed = unavailable();
      if (closed !== null) return closed;
      const kept = [...saved.values()].flatMap(({ values }) =>
        values._tag === "address" ? [JSON.stringify(values.address)] : [],
      );
      let added = 0;
      for (const address of addresses) {
        const fields = Redacted.value(address);
        if (kept.includes(JSON.stringify(fields))) continue;
        kept.push(JSON.stringify(fields));
        added += 1;
        store({
          name: SecretName.make(`imported-address-${added}`),
          draft: { _tag: "address", address },
          access: { _tag: "bots", botIds: [] },
          forYou: true,
        });
      }
      return done({ added, unchanged: addresses.length - added });
    },
    importCards: (cards) => {
      const closed = unavailable();
      if (closed !== null) return closed;
      const kept = [...saved.values()].flatMap(({ values }) =>
        values._tag === "card" ? [values.card.number] : [],
      );
      let added = 0;
      for (const card of cards) {
        const { number } = Redacted.value(card);
        if (kept.includes(number)) continue;
        kept.push(number);
        added += 1;
        store({
          name: SecretName.make(`imported-card-${added}`),
          draft: { _tag: "card", card },
          access: { _tag: "bots", botIds: [] },
          forYou: true,
        });
      }
      return done({ added, unchanged: cards.length - added });
    },
  };
}

/** Copies a sample value as a browser does: it stays on the clipboard. */
const copySample = (value: Redacted.Redacted<string>): Promise<boolean> =>
  writeClipboard(Redacted.value(value));

/** What a page asks of the sample's secrets, none of which refuses. */
export const sampleSecretsIntents = (secrets: SecretsHandle): SecretsIntents => ({
  ...secrets,
  copy: copySample,
  remove: ({ id }) => void secrets.remove(id),
  setAccess: ({ id }, access) => void secrets.setAccess(id, access),
  setForYou: ({ id }, forYou) => void secrets.setForYou(id, forYou),
});

/** Sample secrets for one gallery frame, as they change. */
export function useSampleSecrets(options: Options): SecretsAccess {
  const [secrets] = useState(() => sampleSecrets(options));
  const view = useSyncExternalStore(secrets.view.subscribe, secrets.view.get);
  return { view, intents: sampleSecretsIntents(secrets) };
}
