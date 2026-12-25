// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SecretsFailure, SecretsResult } from "@j3-bots/client-runtime";
import { clockTime } from "@j3-bots/client-runtime/presentation";
import { activityTime, secretsStateText } from "@j3-bots/client-runtime/wording";
import {
  ADDRESS_FIELD_MAX,
  ADDRESS_FIELDS,
  type AddressFields,
  CARD_HOLDER_MAX,
  type CardFields,
  cardNetwork,
  type Secret,
  type SecretAccess,
  type SecretField as Field,
  type SecretId,
  type TotpPreview,
  MAX_SECRET_NAME_LENGTH,
  secretReference,
} from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";
import * as Redacted from "effect/Redacted";
import { ChevronLeftIcon } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useBots, useI18n, usePresentation } from "../../app/context";
import { cn } from "../../lib/cn";
import { Section } from "../SettingsSection";
import { Button } from "../ui/button";
import { PasswordsFile } from "../browserImport/PasswordsFile";
import { ConfirmRemoval } from "../ui/confirm";
import { textField } from "../ui/field";
import { Select } from "../ui/select";
import { Segmented } from "../ui/segmented";
import { SkeletonRows } from "../ui/skeleton";
import {
  addressChanges,
  cardChanges,
  type DraftProblem,
  editChanges,
  expiryText,
  newAddress,
  newCard,
  newSecret,
  type TypedCard,
} from "./drafts";
import {
  AccessPicker,
  asCode,
  MAX_LENGTH,
  Problem,
  SecretField,
  type SecretsAccess,
  Sentence,
  SwitchLine,
  useAccessText,
  useSecretsFailureText,
} from "./parts";
import { countryCodes } from "./countries";
import { CheckupEntry, CheckupPage, detectsLeaks, type LeakDetection, useCheckup } from "./Checkup";
import { hideShownLater } from "./shown";
import { Icon } from "../ui/icon";
import { EmptyLine } from "../ui/empty";

/** Runs one request at a time, saying how its last run failed. */
function useRequest() {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<SecretsFailure | null>(null);
  const run = <A,>(request: () => Promise<SecretsResult<A>>, onDone?: (value: A) => void) => {
    if (busy) return;
    setBusy(true);
    setFailure(null);
    void request().then(
      (result) => {
        setBusy(false);
        if (result._tag === "failed") setFailure(result.failure);
        else onDone?.(result.value);
      },
      () => {
        setBusy(false);
        setFailure({ _tag: "unexpected" });
      },
    );
  };
  return { busy, failure, run };
}

type Screen =
  | { readonly _tag: "list" }
  | { readonly _tag: "add" }
  | { readonly _tag: "checkup" }
  /** One secret, opened from the list or from the checkup, which Back returns to. */
  | { readonly _tag: "secret"; readonly id: SecretId; readonly from: "list" | "checkup" };

/**
 * Settings → Passwords and secrets: what stands in the way while secrets cannot be used,
 * and otherwise every secret, with a page for each, a way to add one and, below
 * them, a way to bring in the passwords another browser exported.
 * Values show only on request, for a while, and the server records each
 * time one is shown.
 */
export function SecretsSection({
  secrets,
  personLogins,
  checkup: checkupOn,
  leakDetection,
  addresses,
  cards,
}: {
  readonly secrets: SecretsAccess;
  /** The server fills the person's own logins: a login can be for them. */
  readonly personLogins: boolean;
  /** The server runs Password Checkup over the logins (decision 0176). */
  readonly checkup: boolean;
  /** The switch for its leak checks; null from a server that has none. */
  readonly leakDetection: LeakDetection | null;
  /** The server keeps addresses the person fills forms with (decision 0144): one can be added. */
  readonly addresses: boolean;
  /** The server keeps cards the person fills forms with (decision 0146): one can be added. */
  readonly cards: boolean;
}) {
  const i18n = useI18n();
  const failureText = useSecretsFailureText();
  const [screen, setScreen] = useState<Screen>({ _tag: "list" });
  const { view } = secrets;
  const list = () => setScreen({ _tag: "list" });
  // Asked here: a secret's page goes as it is deleted.
  const [deleting, setDeleting] = useState<Secret | null>(null);
  const shownIn = useRef<HTMLDivElement>(null);
  const logins =
    view._tag === "ready" && view.secrets !== null
      ? view.secrets.filter((secret) => secret.kind._tag === "login")
      : [];
  const checkupShown = checkupOn && logins.length > 0;
  const checkup = useCheckup(secrets, checkupShown, detectsLeaks(leakDetection));

  const leave = (from: "list" | "checkup") =>
    setScreen(from === "checkup" ? { _tag: "checkup" } : { _tag: "list" });

  const body = () => {
    if (view._tag === "loading") return <SkeletonRows />;
    const blocked = secretsStateText(view.status, i18n);
    if (blocked !== null) return <p className="text-sm text-muted-foreground">{blocked}</p>;
    if (view.listFailure !== null) {
      return (
        <p role="alert" className="text-xs text-blocked">
          {failureText(view.listFailure)}
        </p>
      );
    }
    if (view.secrets === null) return <SkeletonRows />;
    if (screen._tag === "add")
      return (
        <SecretEditor
          secrets={secrets}
          secret={null}
          addresses={addresses}
          cards={cards}
          onDone={list}
        />
      );
    if (screen._tag === "checkup" && checkupShown) {
      return (
        <CheckupPage
          checkup={checkup}
          logins={logins}
          leakDetection={leakDetection}
          onBack={list}
          onOpen={(id) => setScreen({ _tag: "secret", id, from: "checkup" })}
        />
      );
    }
    if (screen._tag === "secret") {
      const shown = view.secrets.find((secret) => secret.id === screen.id);
      // Deleted elsewhere: the list shows it is gone.
      if (shown !== undefined) {
        return (
          <SecretPage
            key={shown.id}
            secret={shown}
            secrets={secrets}
            personLogins={personLogins}
            onBack={() => leave(screen.from)}
            onDelete={() => setDeleting(shown)}
          />
        );
      }
    }
    return (
      <>
        {checkupShown && (
          <CheckupEntry checkup={checkup} onOpen={() => setScreen({ _tag: "checkup" })} />
        )}
        <SecretList
          list={view.secrets}
          onOpen={(id) => setScreen({ _tag: "secret", id, from: "list" })}
          onAdd={() => setScreen({ _tag: "add" })}
        />
        <div className="pt-5">
          <PasswordsFile secrets={secrets} />
        </div>
      </>
    );
  };

  return (
    <Section>
      <div ref={shownIn} tabIndex={-1} className="flex flex-col gap-3 outline-none">
        {body()}
      </div>
      <ConfirmRemoval
        about={deleting}
        question={({ name }) => ({
          title: i18n.t("secrets.deleteTitle", { name }),
          body: i18n.t("secrets.deleteBody"),
          cancel: i18n.t("secrets.cancel"),
          confirm: i18n.t("secrets.delete"),
        })}
        onConfirm={(secret) => {
          // Its page goes first, so it never shows the secret gone.
          if (screen._tag === "secret") leave(screen.from);
          secrets.intents.remove(secret);
        }}
        onClose={() => setDeleting(null)}
        focusAfter={() => shownIn.current}
      />
    </Section>
  );
}

/** What a secret is, in a line: "Value", "Address", "Card", or "Login" and its sites. */
function useKindText(): (secret: Secret) => string {
  const { t } = useI18n();
  return ({ kind }) => {
    switch (kind._tag) {
      case "value":
        return t("secrets.kind.value");
      case "address":
        return t("secrets.kind.address");
      case "card":
        return t("secrets.kind.card");
      case "login":
        return `${t("secrets.kind.login")} · ${kind.origins.join(", ")}`;
    }
  };
}

/** When a bot last used the secret, and which one while it is still here. */
function useLastUsedText(): (secret: Secret) => string {
  const ctx = usePresentation();
  const { t } = ctx.i18n;
  const bots = useBots();
  return ({ lastUse }) => {
    if (lastUse === null) return t("secrets.neverUsed");
    const when = activityTime(lastUse.at, ctx);
    const bot = bots.get(lastUse.botId);
    return bot === undefined
      ? t("secrets.lastUsedBy", { when })
      : t("secrets.lastUsed", { name: bot.profile.name, when });
  };
}

function SecretList({
  list,
  onOpen,
  onAdd,
}: {
  readonly list: ReadonlyArray<Secret>;
  readonly onOpen: (id: SecretId) => void;
  readonly onAdd: () => void;
}) {
  const { t, plural } = useI18n();
  const kindText = useKindText();
  const accessText = useAccessText();
  const lastUsedText = useLastUsedText();
  return (
    <>
      {list.length === 0 ? (
        <EmptyLine>{t("secrets.empty")}</EmptyLine>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">{plural("secrets.count", list.length)}</p>
          <ul className="-mx-2 flex flex-col">
            {list.map((secret) => (
              <li key={secret.id}>
                <button
                  type="button"
                  onClick={() => onOpen(secret.id)}
                  className="flex w-full min-w-0 flex-col items-start rounded-lg px-2 py-2 text-start hover:bg-muted focus-visible:outline-2 focus-visible:outline-accent"
                >
                  <span className="font-mono text-sm font-medium break-all">{secret.name}</span>
                  <span className="text-xs break-all text-muted-foreground">
                    {kindText(secret)}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {accessText(secret.access)} · {lastUsedText(secret)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <div>
        <Button size="sm" onClick={onAdd}>
          {t("secrets.add")}
        </Button>
      </div>
    </>
  );
}

/** One secret: how bots use it, its values on request, who may use it, and changing or deleting it. */
function SecretPage({
  secret,
  secrets,
  personLogins,
  onBack,
  onDelete,
}: {
  readonly secret: Secret;
  readonly secrets: SecretsAccess;
  readonly personLogins: boolean;
  readonly onBack: () => void;
  readonly onDelete: () => void;
}) {
  const ctx = usePresentation();
  const { t } = ctx.i18n;
  const kindText = useKindText();
  const lastUsedText = useLastUsedText();
  const failureText = useSecretsFailureText();
  const [editing, setEditing] = useState(false);
  // An address or a card is changed whole: its editor starts from its values, shown for it.
  const [editingAddress, setEditingAddress] = useState<AddressFields | null>(null);
  const [editingCard, setEditingCard] = useState<CardFields | null>(null);
  const opening = useRequest();
  const { kind } = secret;
  const fields: ReadonlyArray<Field> =
    kind._tag === "value"
      ? ["value"]
      : kind._tag === "login"
        ? kind.hasTotp
          ? ["username", "password", "totp"]
          : ["username", "password"]
        : [];
  const edit = () => {
    switch (kind._tag) {
      case "address":
        return opening.run(
          () => secrets.intents.revealAddress(secret.id),
          (address) => {
            setEditingAddress(Redacted.value(address));
            setEditing(true);
          },
        );
      case "card":
        return opening.run(
          () => secrets.intents.revealCard(secret.id),
          (card) => {
            setEditingCard(Redacted.value(card));
            setEditing(true);
          },
        );
      case "login":
      case "value":
        return setEditing(true);
    }
  };
  const stopEditing = () => {
    setEditing(false);
    setEditingAddress(null);
    setEditingCard(null);
  };
  return (
    <div className="flex flex-col gap-3">
      <Button size="sm" variant="ghost-muted" className="self-start" onClick={onBack}>
        <Icon icon={ChevronLeftIcon} size="sm" />
        {t("secrets.back")}
      </Button>
      <div className="flex min-w-0 flex-col">
        <h4 className="font-mono text-sm font-medium break-all">{secret.name}</h4>
        <span className="text-xs break-all text-muted-foreground">{kindText(secret)}</span>
        <span className="text-xs text-muted-foreground">
          <Sentence
            parts={ctx.i18n.parts("secrets.reference", {
              reference: asCode(secretReference(secret.name)),
            })}
          />
        </span>
      </div>
      {editing ? (
        <SecretEditor
          secrets={secrets}
          secret={secret}
          address={editingAddress}
          card={editingCard}
          addresses
          cards
          onDone={stopEditing}
        />
      ) : (
        <>
          <div className="flex flex-col gap-1.5">
            <h5 className="text-xs font-medium text-muted-foreground">{t("secrets.values")}</h5>
            {fields.map((field) => (
              <ShownValue key={field} id={secret.id} field={field} secrets={secrets} />
            ))}
            {kind._tag === "address" && <ShownAddress id={secret.id} secrets={secrets} />}
            {kind._tag === "card" && <ShownCard id={secret.id} secrets={secrets} />}
            {kind._tag === "login" && kind.hasTotp && <CodeNow id={secret.id} secrets={secrets} />}
          </div>
          {unreached(secrets) && (
            <p className="text-xs text-muted-foreground">{t("connection.changes.offline")}</p>
          )}
          {((personLogins && kind._tag === "login") ||
            kind._tag === "address" ||
            kind._tag === "card") && <ForYou secret={secret} secrets={secrets} />}
          <AllowedBots secret={secret} secrets={secrets} />
          <div className="flex flex-col text-xs text-muted-foreground">
            <span>{lastUsedText(secret)}</span>
            {secret.lastReveal !== null && (
              <span>
                {t("secrets.lastShown", { when: activityTime(secret.lastReveal.at, ctx) })}
              </span>
            )}
          </div>
          <Problem>{opening.failure === null ? null : failureText(opening.failure)}</Problem>
          <div className="flex flex-wrap justify-end gap-2">
            <Button size="sm" aria-disabled={opening.busy} onClick={edit}>
              {t("secrets.edit")}
            </Button>
            <Button
              size="sm"
              variant="destructive-outline"
              aria-disabled={unreached(secrets)}
              onClick={() => {
                if (!unreached(secrets)) onDelete();
              }}
            >
              {t("secrets.delete")}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

const fieldLabel = {
  value: "secrets.field.value",
  username: "secrets.field.username",
  password: "secrets.field.password",
  totp: "secrets.field.totp",
  address: "secrets.field.address",
  card: "secrets.field.card",
} as const satisfies Record<Field, string>;

/** What each of an address's fields is called. */
const addressFieldLabel = {
  name: "secrets.address.name",
  organization: "secrets.address.organization",
  streetAddress: "secrets.address.streetAddress",
  neighborhood: "secrets.address.neighborhood",
  city: "secrets.address.city",
  region: "secrets.address.region",
  postalCode: "secrets.address.postalCode",
  country: "secrets.address.country",
  phone: "secrets.address.phone",
  email: "secrets.address.email",
} as const satisfies Record<keyof AddressFields, string>;

/** A country's name in the reader's language, or its code where the language has none. */
function useCountryName(): (code: string) => string {
  const { locale } = useI18n();
  const names = useMemo(() => new Intl.DisplayNames([locale], { type: "region" }), [locale]);
  return (code) => names.of(code) ?? code;
}

/**
 * An address's values, hidden until asked for, shown as the lines it is
 * written in, each field it has under its name. Shown, they go after a
 * while, as one value does (`hideShownLater`).
 */
function ShownAddress({ id, secrets }: { readonly id: SecretId; readonly secrets: SecretsAccess }) {
  const { t } = useI18n();
  const failureText = useSecretsFailureText();
  const countryName = useCountryName();
  const [address, setAddress] = useState<AddressFields | null>(null);
  const reveal = useRequest();
  useEffect(() => {
    if (address === null) return;
    return hideShownLater(() => setAddress(null), document);
  }, [address]);
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <span className="text-xs text-muted-foreground">{t("secrets.field.address")}</span>
        <span className="flex min-w-0 items-center gap-1">
          {reveal.failure !== null && (
            <span className="text-xs text-blocked">{failureText(reveal.failure)}</span>
          )}
          <Button
            size="sm"
            variant="ghost-muted"
            aria-disabled={reveal.busy}
            onClick={() => {
              if (address !== null) setAddress(null);
              else
                reveal.run(
                  () => secrets.intents.revealAddress(id),
                  (shown) => setAddress(Redacted.value(shown)),
                );
            }}
          >
            {address === null ? t("secrets.show") : t("secrets.hide")}
          </Button>
        </span>
      </div>
      {address !== null && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-lg bg-muted px-3 py-2 text-xs">
          {ADDRESS_FIELDS.filter((field) => address[field] !== "").map((field) => (
            <div key={field} className="contents">
              <dt className="text-muted-foreground">{t(addressFieldLabel[field])}</dt>
              <dd className="min-w-0 break-words whitespace-pre-line">
                {field === "country" ? countryName(address.country) : address[field]}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

/** A card number in groups of four, as it is printed on most cards. */
const grouped = (number: string): string => number.replace(/(\d{4})(?=\d)/g, "$1 ");

/**
 * A card's values, hidden until asked for: its number, the name on it and
 * when it expires. Shown, they go after a while, as one value does
 * (`hideShownLater`).
 */
function ShownCard({ id, secrets }: { readonly id: SecretId; readonly secrets: SecretsAccess }) {
  const { t } = useI18n();
  const failureText = useSecretsFailureText();
  const [card, setCard] = useState<CardFields | null>(null);
  const reveal = useRequest();
  useEffect(() => {
    if (card === null) return;
    return hideShownLater(() => setCard(null), document);
  }, [card]);
  const expiry = card === null ? "" : expiryText(card.expiryMonth, card.expiryYear);
  const network = card === null ? null : cardNetwork(card.number);
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <span className="text-xs text-muted-foreground">{t("secrets.field.card")}</span>
        <span className="flex min-w-0 items-center gap-1">
          {reveal.failure !== null && (
            <span className="text-xs text-blocked">{failureText(reveal.failure)}</span>
          )}
          <Button
            size="sm"
            variant="ghost-muted"
            aria-disabled={reveal.busy}
            onClick={() => {
              if (card !== null) setCard(null);
              else
                reveal.run(
                  () => secrets.intents.revealCard(id),
                  (shown) => setCard(Redacted.value(shown)),
                );
            }}
          >
            {card === null ? t("secrets.show") : t("secrets.hide")}
          </Button>
        </span>
      </div>
      {card !== null && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-lg bg-muted px-3 py-2 text-xs">
          <dt className="text-muted-foreground">{t("secrets.card.number")}</dt>
          <dd className="min-w-0 font-mono break-all">
            {grouped(card.number)}
            {network !== null && (
              <span className="ms-2 font-sans text-muted-foreground">{network}</span>
            )}
          </dd>
          {card.holder !== "" && (
            <>
              <dt className="text-muted-foreground">{t("secrets.card.holder")}</dt>
              <dd className="min-w-0 break-words">{card.holder}</dd>
            </>
          )}
          {expiry !== "" && (
            <>
              <dt className="text-muted-foreground">{t("secrets.card.expiry")}</dt>
              <dd className="font-mono">{expiry}</dd>
            </>
          )}
        </dl>
      )}
    </div>
  );
}

/**
 * One value of a secret, hidden until asked for. Shown, it goes after a
 * while (`hideShownLater`), as it does when the operator hides it, the page
 * is hidden, or the page of the secret goes away with Settings.
 */
function ShownValue({
  id,
  field,
  secrets,
}: {
  readonly id: SecretId;
  readonly field: Field;
  readonly secrets: SecretsAccess;
}) {
  const { t } = useI18n();
  const failureText = useSecretsFailureText();
  const [value, setValue] = useState<Redacted.Redacted<string> | null>(null);
  // What the last Copy did: copied, or, where the page has no clipboard (plain
  // HTTP on the local network) or the browser refused, selected to copy by hand.
  const [copied, setCopied] = useState<"copied" | "selected" | null>(null);
  const shownRef = useRef<HTMLElement>(null);
  const reveal = useRequest();
  useEffect(() => {
    if (value === null) return;
    const stop = hideShownLater(() => setValue(null), document);
    return () => {
      stop();
      setCopied(null);
    };
  }, [value]);
  useEffect(() => {
    if (copied !== "copied") return;
    const settle = window.setTimeout(() => setCopied(null), 1500);
    return () => window.clearTimeout(settle);
  }, [copied]);
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <span className="text-xs text-muted-foreground">{t(fieldLabel[field])}</span>
      <span className="flex min-w-0 items-center gap-1">
        {value !== null && (
          <code
            ref={shownRef}
            className="min-w-0 truncate rounded bg-muted px-1.5 py-0.5 font-mono text-xs"
          >
            {Redacted.value(value)}
          </code>
        )}
        {reveal.failure !== null && (
          <span className="text-xs text-blocked">{failureText(reveal.failure)}</span>
        )}
        {value !== null && (
          <Button
            size="sm"
            variant="ghost-muted"
            onClick={() =>
              void secrets.intents.copy(value).then((done) => {
                if (done) return setCopied("copied");
                if (shownRef.current) window.getSelection()?.selectAllChildren(shownRef.current);
                setCopied("selected");
              })
            }
          >
            {copied === "copied" ? t("secrets.copied") : t("secrets.copy")}
          </Button>
        )}
        {value !== null && copied === "selected" && (
          <span role="status" className="text-xs text-muted-foreground">
            {t("secrets.selected")}
          </span>
        )}
        <Button
          size="sm"
          variant="ghost-muted"
          aria-disabled={reveal.busy}
          onClick={() => {
            if (value !== null) setValue(null);
            else reveal.run(() => secrets.intents.reveal(id, field), setValue);
          }}
        >
          {value === null ? t("secrets.show") : t("secrets.hide")}
        </Button>
      </span>
    </div>
  );
}

/** The login's one-time code now, to check it against the site's, until it is no longer valid. */
function CodeNow({ id, secrets }: { readonly id: SecretId; readonly secrets: SecretsAccess }) {
  const ctx = usePresentation();
  const { t } = ctx.i18n;
  const failureText = useSecretsFailureText();
  const [code, setCode] = useState<TotpPreview | null>(null);
  const preview = useRequest();
  const valid = code !== null && DateTime.isLessThan(ctx.now, code.validUntil);
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <span className="text-xs text-muted-foreground">{t("secrets.code")}</span>
      {valid ? (
        <span className="flex items-center gap-2">
          <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-sm tracking-widest">
            {Redacted.value(code.code)}
          </code>
          <span className="text-xs text-muted-foreground">
            {t("secrets.codeUntil", { time: clockTime(code.validUntil, ctx) })}
          </span>
        </span>
      ) : (
        <span className="flex items-center gap-1">
          {preview.failure !== null && (
            <span className="text-xs text-blocked">{failureText(preview.failure)}</span>
          )}
          <Button
            size="sm"
            variant="ghost-muted"
            aria-disabled={preview.busy}
            onClick={() => preview.run(() => secrets.intents.totpPreview(id), setCode)}
          >
            {t("secrets.codeShow")}
          </Button>
        </span>
      )}
    </div>
  );
}

/**
 * Whether the server cannot be reached now: a deletion, and who may use a
 * secret, then wait, so what shows is always what holds.
 */
const unreached = ({ view }: SecretsAccess) => view._tag === "ready" && view.stale;

/**
 * Whether the desktop's browser fills the login, the address or the card for
 * the person, apart from the bots that may use it (decisions 0114, 0144 and 0146),
 * changed as soon as they change it.
 */
function ForYou({ secret, secrets }: { readonly secret: Secret; readonly secrets: SecretsAccess }) {
  const { t } = useI18n();
  const hint = {
    login: "desktopBrowser.logins.forYou.hint",
    value: "desktopBrowser.logins.forYou.hint",
    address: "desktopBrowser.addresses.forYou.hint",
    card: "desktopBrowser.cards.forYou.hint",
  } as const satisfies Record<Secret["kind"]["_tag"], string>;
  return (
    <div className="flex flex-col">
      <SwitchLine
        label={t("desktopBrowser.logins.forYou")}
        checked={secret.forYou}
        disabled={unreached(secrets)}
        onChange={(forYou) => secrets.intents.setForYou(secret, forYou)}
      />
      <span className="text-xs text-muted-foreground">{t(hint[secret.kind._tag])}</span>
    </div>
  );
}

/** Which bots may use the secret, changed as soon as the operator changes it. */
function AllowedBots({
  secret,
  secrets,
}: {
  readonly secret: Secret;
  readonly secrets: SecretsAccess;
}) {
  const { t } = useI18n();
  const bots = [...useBots().values()];
  const titleId = useId();
  return (
    <div role="group" aria-labelledby={titleId} className="flex flex-col gap-1">
      <h5 id={titleId} className="text-xs font-medium text-muted-foreground">
        {t("secrets.bots")}
      </h5>
      <AccessPicker
        bots={bots}
        access={secret.access}
        disabled={unreached(secrets)}
        onChange={(access) => secrets.intents.setAccess(secret, access)}
      />
    </div>
  );
}

type Kind = Secret["kind"]["_tag"];

/** What a field the operator must fix says. */
const problemKey = {
  name: "secrets.nameInvalid",
  sites: "secrets.siteInvalid",
  password: "secrets.passwordRequired",
  value: "secrets.valueRequired",
  address: "secrets.addressRequired",
  cardNumber: "secrets.cardNumberInvalid",
  expiry: "secrets.expiryInvalid",
} as const satisfies Record<DraftProblem, string>;

const NO_ADDRESS: AddressFields = {
  name: "",
  organization: "",
  streetAddress: "",
  neighborhood: "",
  city: "",
  region: "",
  postalCode: "",
  country: "",
  phone: "",
  email: "",
};

/** An address's fields, as a form for the person to fill. */
function AddressForm({
  address,
  onChange,
  invalid,
  describedBy,
}: {
  readonly address: AddressFields;
  readonly onChange: (address: AddressFields) => void;
  readonly invalid: boolean;
  readonly describedBy: string;
}) {
  const { t } = useI18n();
  const countryName = useCountryName();
  const streetId = useId();
  const countryId = useId();
  const countries = useMemo(
    () =>
      countryCodes()
        .map((code) => ({ code, name: countryName(code) }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [countryName],
  );
  const set = (field: keyof AddressFields) => (value: string) =>
    onChange({ ...address, [field]: value });
  const line = (field: Exclude<keyof AddressFields, "streetAddress" | "country">) => (
    <SecretField
      key={field}
      label={t(addressFieldLabel[field])}
      value={address[field]}
      onChange={set(field)}
      maxLength={ADDRESS_FIELD_MAX[field]}
      invalid={invalid}
      describedBy={describedBy}
    />
  );
  return (
    <>
      {line("name")}
      {line("organization")}
      <div className="flex flex-col gap-1">
        <label htmlFor={streetId} className="text-xs font-medium">
          {t(addressFieldLabel.streetAddress)}
        </label>
        <textarea
          id={streetId}
          value={address.streetAddress}
          rows={2}
          maxLength={ADDRESS_FIELD_MAX.streetAddress}
          aria-invalid={invalid}
          aria-describedby={describedBy}
          onChange={(event) => set("streetAddress")(event.currentTarget.value)}
          className={cn(textField, "py-2")}
        />
      </div>
      {line("neighborhood")}
      <div className="grid gap-3 sm:grid-cols-2">
        {line("city")}
        {line("region")}
        {line("postalCode")}
        <div className="flex flex-col gap-1">
          <label htmlFor={countryId} className="text-xs font-medium">
            {t(addressFieldLabel.country)}
          </label>
          <Select
            id={countryId}
            value={address.country}
            onChange={(event) => set("country")(event.currentTarget.value)}
          >
            <option value="">{t("secrets.address.noCountry")}</option>
            {countries.map((country) => (
              <option key={country.code} value={country.code}>
                {country.name}
              </option>
            ))}
          </Select>
        </div>
      </div>
      {line("phone")}
      {line("email")}
    </>
  );
}

const NO_CARD: TypedCard = { number: "", holder: "", expiry: "" };

/** A card's fields, as a form for the person to fill. Its security code is never asked for. */
function CardForm({
  card,
  onChange,
  tried,
  describedBy,
}: {
  readonly card: TypedCard;
  readonly onChange: (card: TypedCard) => void;
  readonly tried: DraftProblem | null;
  readonly describedBy: string;
}) {
  const { t } = useI18n();
  return (
    <>
      <SecretField
        label={t("secrets.card.number")}
        value={card.number}
        onChange={(number) => onChange({ ...card, number })}
        mono
        inputMode="numeric"
        maxLength={23}
        invalid={tried === "cardNumber"}
        describedBy={describedBy}
      />
      <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
        <SecretField
          label={t("secrets.card.holder")}
          value={card.holder}
          onChange={(holder) => onChange({ ...card, holder })}
          maxLength={CARD_HOLDER_MAX}
        />
        <SecretField
          label={t("secrets.card.expiry")}
          placeholder={t("secrets.card.expiryPlaceholder")}
          value={card.expiry}
          onChange={(expiry) => onChange({ ...card, expiry })}
          mono
          inputMode="numeric"
          maxLength={9}
          invalid={tried === "expiry"}
          describedBy={describedBy}
        />
      </div>
      <p className="text-xs text-muted-foreground">{t("secrets.card.noCode")}</p>
    </>
  );
}

const kindHint = {
  login: "secrets.kind.loginHint",
  value: "secrets.kind.valueHint",
  address: "secrets.kind.addressHint",
  card: "secrets.kind.cardHint",
} as const satisfies Record<Kind, string>;

/**
 * Adds a secret, or changes one (`secret`). Changing, the values left empty
 * keep what the secret has; a login's one-time code key can be removed.
 */
function SecretEditor({
  secrets,
  secret,
  address: savedAddress = null,
  card: savedCard = null,
  addresses,
  cards,
  onDone,
}: {
  readonly secrets: SecretsAccess;
  readonly secret: Secret | null;
  /** The address's values now, when `secret` is an address. */
  readonly address?: AddressFields | null;
  /** The card's values now, when `secret` is a card. */
  readonly card?: CardFields | null;
  /** An address can be added. */
  readonly addresses: boolean;
  /** A card can be added. */
  readonly cards: boolean;
  readonly onDone: () => void;
}) {
  const { t } = useI18n();
  const failureText = useSecretsFailureText();
  const bots = [...useBots().values()];
  const kindId = useId();
  const sitesId = useId();
  const sitesHintId = useId();
  const botsId = useId();
  const problemId = useId();
  const [kind, setKind] = useState<Kind>(secret?.kind._tag ?? "login");
  const [name, setName] = useState<string>(secret?.name ?? "");
  const [sites, setSites] = useState(
    secret?.kind._tag === "login" ? secret.kind.origins.join("\n") : "",
  );
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [totp, setTotp] = useState("");
  const [removeTotp, setRemoveTotp] = useState(false);
  const [value, setValue] = useState("");
  const [address, setAddress] = useState<AddressFields>(savedAddress ?? NO_ADDRESS);
  const [card, setCard] = useState<TypedCard>(
    savedCard === null
      ? NO_CARD
      : {
          number: savedCard.number,
          holder: savedCard.holder,
          expiry: expiryText(savedCard.expiryMonth, savedCard.expiryYear),
        },
  );
  // An address or a card the person adds is for them, unless they say otherwise.
  const [forYou, setForYou] = useState(true);
  const [access, setAccess] = useState<SecretAccess>({ _tag: "bots", botIds: [] });
  const [tried, setTried] = useState<DraftProblem | null>(null);
  const { busy, failure, run } = useRequest();
  const hasTotp = secret?.kind._tag === "login" && secret.kind.hasTotp;
  const login = kind === "login";

  const submit = () => {
    if (kind === "card") {
      if (secret === null) {
        const added = newCard(name, card, access, forYou);
        setTried(added._tag === "invalid" ? added.problem : null);
        if (added._tag === "ready") run(() => secrets.intents.add(added.value, null), onDone);
        return;
      }
      const changes = cardChanges(name, card);
      setTried(changes._tag === "invalid" ? changes.problem : null);
      if (changes._tag === "ready")
        run(() => secrets.intents.update(secret.id, changes.value), onDone);
      return;
    }
    if (kind === "address") {
      if (secret === null) {
        const added = newAddress(name, address, access, forYou);
        setTried(added._tag === "invalid" ? added.problem : null);
        if (added._tag === "ready") run(() => secrets.intents.add(added.value, null), onDone);
        return;
      }
      const changes = addressChanges(name, address);
      setTried(changes._tag === "invalid" ? changes.problem : null);
      if (changes._tag === "ready")
        run(() => secrets.intents.update(secret.id, changes.value), onDone);
      return;
    }
    const typed = { name, sites, username, password, totp, removeTotp, value };
    if (secret === null) {
      const added = newSecret(login, typed, access);
      setTried(added._tag === "invalid" ? added.problem : null);
      if (added._tag === "ready") run(() => secrets.intents.add(added.value, null), onDone);
      return;
    }
    const changes = editChanges(login, typed);
    setTried(changes._tag === "invalid" ? changes.problem : null);
    if (changes._tag === "ready")
      run(() => secrets.intents.update(secret.id, changes.value), onDone);
  };

  return (
    <form
      className="flex flex-col gap-3 rounded-lg bg-surface p-3"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {secret === null ? (
        <div className="flex flex-col gap-1">
          <span id={kindId} className="text-xs font-medium">
            {t("secrets.add")}
          </span>
          <Segmented
            value={kind}
            onChange={setKind}
            labelledBy={kindId}
            options={[
              { value: "login", label: t("secrets.kind.login") },
              { value: "value", label: t("secrets.kind.value") },
              ...(addresses
                ? [{ value: "address" as const, label: t("secrets.kind.address") }]
                : []),
              ...(cards ? [{ value: "card" as const, label: t("secrets.kind.card") }] : []),
            ]}
          />
          <p className="text-xs text-muted-foreground">{t(kindHint[kind])}</p>
        </div>
      ) : (
        <h5 className="text-sm font-medium">{t("secrets.editTitle", { name: secret.name })}</h5>
      )}
      <SecretField
        label={t("secrets.name")}
        hint={t("secrets.nameHint")}
        value={name}
        onChange={setName}
        mono
        maxLength={MAX_SECRET_NAME_LENGTH}
        invalid={tried === "name"}
        describedBy={problemId}
      />
      {kind === "card" ? (
        <CardForm card={card} onChange={setCard} tried={tried} describedBy={problemId} />
      ) : kind === "address" ? (
        <AddressForm
          address={address}
          onChange={setAddress}
          invalid={tried === "address"}
          describedBy={problemId}
        />
      ) : login ? (
        <>
          <div className="flex flex-col gap-1">
            <label htmlFor={sitesId} className="text-xs font-medium">
              {t("secrets.sites")}
            </label>
            <textarea
              id={sitesId}
              value={sites}
              rows={2}
              spellCheck={false}
              aria-invalid={tried === "sites"}
              aria-describedby={`${sitesHintId} ${problemId}`}
              onChange={(event) => setSites(event.currentTarget.value)}
              className={cn(textField, "py-2")}
            />
            <p id={sitesHintId} className="text-2xs text-muted-foreground">
              {t("secrets.sitesHint")}
            </p>
          </div>
          <SecretField
            label={t("secrets.field.username")}
            hint={secret === null ? undefined : t("secrets.keepUsername")}
            value={username}
            onChange={setUsername}
            mono
            maxLength={MAX_LENGTH.username}
          />
          <SecretField
            label={t("secrets.field.password")}
            hint={secret === null ? undefined : t("secrets.keepPassword")}
            value={password}
            onChange={setPassword}
            masked
            maxLength={MAX_LENGTH.password}
            invalid={tried === "password"}
            describedBy={problemId}
          />
          {!removeTotp && (
            <SecretField
              label={t("secrets.field.totp")}
              hint={hasTotp ? t("secrets.keepTotp") : t("ask.totpHint")}
              value={totp}
              onChange={setTotp}
              masked
              maxLength={MAX_LENGTH.totp}
            />
          )}
          {hasTotp && (
            <SwitchLine
              label={t("secrets.removeTotp")}
              checked={removeTotp}
              onChange={setRemoveTotp}
            />
          )}
        </>
      ) : (
        <SecretField
          label={t("secrets.field.value")}
          hint={secret === null ? t("ask.valueHint") : t("secrets.keepValue")}
          value={value}
          onChange={setValue}
          masked
          maxLength={MAX_LENGTH.value}
          invalid={tried === "value"}
          describedBy={problemId}
        />
      )}
      {secret === null && (kind === "address" || kind === "card") && (
        <SwitchLine
          label={t("desktopBrowser.logins.forYou")}
          checked={forYou}
          onChange={setForYou}
        />
      )}
      {secret === null && (
        <div role="group" aria-labelledby={botsId} className="flex flex-col gap-1">
          <span id={botsId} className="text-xs font-medium">
            {t("secrets.bots")}
          </span>
          <AccessPicker bots={bots} access={access} onChange={setAccess} />
        </div>
      )}
      <Problem id={problemId}>
        {tried !== null ? t(problemKey[tried]) : failure === null ? null : failureText(failure)}
      </Problem>
      <div className="flex justify-end gap-2">
        <Button size="sm" onClick={onDone}>
          {t("secrets.cancel")}
        </Button>
        <Button type="submit" variant="primary" size="sm" aria-disabled={busy}>
          {t("secrets.save")}
        </Button>
      </div>
    </form>
  );
}
