// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { BotId, DeviceId, Label, NonNegativeInt, OpenLiterals, PositiveInt } from "./base.ts";

// ---------------------------------------------------------------------------
// Secrets: what the operator types for bots to use without reading
// (docs/architecture/server.md, "Secrets"). A secret is a login or a single
// value, sealed on the server under a key it holds itself. Every value travels
// as a redacted type: printing, logging or failing on one shows `<redacted>`,
// never the value. A bot names a secret by reference (`secret:<name>`), and
// the server puts the value where it is used.
// ---------------------------------------------------------------------------

/**
 * A secret's id. The client that adds it chooses it, so adding again after a
 * lost reply finds the secret it added instead of adding another. Logins
 * saved before secrets kept the `cred_` ids they had.
 */
export const SecretId = Schema.String.check(
  Schema.isPattern(/^(?:sec|cred)_[0-9a-z]{16,40}$/),
).pipe(Schema.brand("SecretId"));
export type SecretId = typeof SecretId.Type;

/** The longest name a secret takes. */
export const MAX_SECRET_NAME_LENGTH = 64;

/**
 * A secret's name: what a reference names it by (`secret:<name>`), unique
 * among the operator's secrets. Lower-case letters, digits, `-` and `_`,
 * starting with a letter or a digit, so it reads the same in a header, an
 * argument or an environment variable's value.
 */
export const SecretName = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9_-]{0,63}$/)).pipe(
  Schema.brand("SecretName"),
);
export type SecretName = typeof SecretName.Type;

/** What a bot is handed for a secret: its reference, never its value. */
export const secretReference = (name: SecretName): string => `secret:${name}`;

/**
 * Where a connector's setting takes a secret's value: `${secret:<name>}`, or
 * `${secret:<name>.username}` / `.password` for a login's, anywhere in its
 * text. The name is captured first and the login's value second. Anything
 * else between `${secret:` and `}` is not a reference. A new expression each
 * call, since a global one keeps where it last matched.
 */
export const secretReferencePattern = (): RegExp =>
  new RegExp(
    `\\$\\{secret:([a-z0-9][a-z0-9_-]{0,${MAX_SECRET_NAME_LENGTH - 1}})(?:\\.(username|password))?\\}`,
    "g",
  );

/** Whether `text` holds a reference to a secret, whose value the server puts there. */
export const holdsSecretReference = (text: string): boolean => secretReferencePattern().test(text);

// Not `link.ts`'s parser: that module reaches the entries, which reach this one.
const parseUrl: (text: string) => Option.Option<URL> = Option.liftThrowable(
  (text: string) => new URL(text),
);

const isHttp = (url: URL) => url.protocol === "http:" || url.protocol === "https:";

/**
 * Whether a login may go to the page at `url`: over `https:`, or over plain
 * `http:` to the computer whose browser loads the page, where it crosses no
 * network. That computer is `localhost` and any name under it, `127.0.0.0/8`
 * and `[::1]`: the hosts Chromium counts as itself (`IsLocalhost`), and
 * whose pages it treats as secure.
 */
export const loginMayGoTo = (url: URL): boolean =>
  url.protocol === "https:" ||
  (url.protocol === "http:" &&
    (/^(?:.+\.)?localhost\.?$/.test(url.hostname) ||
      url.hostname === "[::1]" ||
      /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(url.hostname)));

/**
 * Where a login is used: an `http:` or `https:` origin, scheme, host and
 * port exactly, in the form a browser writes it (a punycode host, no default
 * port). Never a domain or a pattern: `https://example.com` does not cover
 * `https://accounts.example.com`.
 */
export const SiteOrigin = Schema.String.check(
  Schema.makeFilter(
    (text: string) =>
      Option.exists(parseUrl(text), (url) => isHttp(url) && url.origin === text) ||
      "an http: or https: origin",
  ),
).pipe(Schema.brand("SiteOrigin"));
export type SiteOrigin = typeof SiteOrigin.Type;

const decodeSiteOrigin = Schema.decodeUnknownOption(SiteOrigin);

/**
 * The origin of what was typed or given: a whole address (`https://example.com/login`
 * gives `https://example.com`), or a bare host, read as `https`. None when it
 * names no `http:` or `https:` origin, or carries a user name.
 */
export const siteOriginOf = (text: string): Option.Option<SiteOrigin> => {
  const typed = text.trim();
  if (typed === "") return Option.none();
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(typed) ? typed : `https://${typed}`;
  return Option.flatMap(parseUrl(withScheme), (url) =>
    isHttp(url) && url.username === "" && url.password === ""
      ? decodeSiteOrigin(url.origin)
      : Option.none(),
  );
};

/** The most origins one login is saved for. */
export const MAX_LOGIN_ORIGINS = 10;

export const LoginOrigins = Schema.NonEmptyArray(SiteOrigin).check(
  Schema.isMaxLength(MAX_LOGIN_ORIGINS),
);
export type LoginOrigins = typeof LoginOrigins.Type;

/**
 * A secret of `min` to `max` characters, redacted as soon as it is decoded
 * and checked only then, so neither a refused value nor a log of the
 * request prints it.
 */
const secret = (min: number, max: number) =>
  Schema.Redacted(Schema.String).check(
    Schema.makeFilter(
      (value: Redacted.Redacted<string>) => {
        const length = Redacted.value(value).length;
        return length >= min && length <= max;
      },
      { expected: `a value of ${min} to ${max} characters` },
    ),
  );

/** A login's user name. Some logins have none. */
export const LoginUsername = secret(0, 1_000);
export const LoginPassword = secret(1, 10_000);

/**
 * A one-time code generator, as the site gives it: the secret in base32, or
 * an `otpauth://totp/` address that carries it with its settings.
 */
export const TotpSetup = secret(1, 4_000);

/** A single value: a token, an API key. */
export const SecretValue = secret(1, 10_000);

/**
 * A postal address, as the person keeps one to fill forms with (an address
 * secret): every field plain text, empty when the address has none of it.
 *
 * - `streetAddress`: the street lines, one per line, as a form's
 *   `street-address` takes them;
 * - `neighborhood`: what some countries write between the street and the
 *   city (a Brazilian "bairro"), a form's `address-level3`;
 * - `city`, `region` (a state or province), `postalCode`;
 * - `country`: a region code of ISO 3166-1 (`BR`, `US`), or empty.
 */
export const AddressFields = Schema.Struct({
  name: Schema.String,
  organization: Schema.String,
  streetAddress: Schema.String,
  neighborhood: Schema.String,
  city: Schema.String,
  region: Schema.String,
  postalCode: Schema.String,
  country: Schema.String,
  phone: Schema.String,
  email: Schema.String,
});
export type AddressFields = typeof AddressFields.Type;

/** The longest each of an address's fields may be; the street lines together take more. */
export const ADDRESS_FIELD_MAX: Readonly<Record<keyof AddressFields, number>> = {
  name: 200,
  organization: 200,
  streetAddress: 1_000,
  neighborhood: 200,
  city: 200,
  region: 200,
  postalCode: 40,
  country: 2,
  phone: 60,
  email: 320,
};

/** The fields of an address, in the order a form and Settings show them. */
export const ADDRESS_FIELDS: ReadonlyArray<keyof AddressFields> = [
  "name",
  "organization",
  "streetAddress",
  "neighborhood",
  "city",
  "region",
  "postalCode",
  "country",
  "phone",
  "email",
];

/** Whether `fields` is an address a secret keeps: each field within its length, one at least given, the country a region code. */
export const isAddress = (fields: AddressFields): boolean =>
  ADDRESS_FIELDS.every((key) => fields[key].length <= ADDRESS_FIELD_MAX[key]) &&
  ADDRESS_FIELDS.some((key) => fields[key].trim() !== "") &&
  (fields.country === "" || /^[A-Z]{2}$/.test(fields.country));

/** An address street's first line. */
const firstLine = (street: string) =>
  street
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line !== "") ?? "";

/**
 * The line an address is named by in the list under a field: the person's
 * name and the street's first line, as Chrome's list names one, or what the
 * address has when it has neither.
 */
export const addressLabel = (address: AddressFields): string => {
  const parts = [address.name.trim(), firstLine(address.streetAddress)].filter(
    (part) => part !== "",
  );
  const shown =
    parts.length > 0
      ? parts
      : [address.organization, address.city, address.email, address.phone]
          .map((part) => part.trim())
          .filter((part) => part !== "")
          .slice(0, 1);
  return shown.join(", ").slice(0, 300);
};

/**
 * An address's values, redacted as soon as they are decoded and checked only
 * then (`isAddress`), as every secret's are.
 */
export const SavedAddress = Schema.Redacted(AddressFields).check(
  Schema.makeFilter((value: Redacted.Redacted<AddressFields>) => isAddress(Redacted.value(value)), {
    expected: "an address with at least one field, each within its length",
  }),
);
export type SavedAddress = typeof SavedAddress.Type;

/**
 * A payment card, as the person keeps one to fill forms with (a card secret,
 * decision 0146): its number (digits only), the name on it, and when it
 * expires (`expiryMonth` two digits, `expiryYear` four), each expiry field
 * empty when not given. No security code is kept: a site asks the person for
 * it each time.
 */
export const CardFields = Schema.Struct({
  number: Schema.String,
  holder: Schema.String,
  expiryMonth: Schema.String,
  expiryYear: Schema.String,
});
export type CardFields = typeof CardFields.Type;

/** The longest name on a card a secret keeps. */
export const CARD_HOLDER_MAX = 200;

/** Whether `number`'s digits pass the check every card number carries (Luhn's). */
const luhn = (number: string): boolean => {
  let sum = 0;
  for (let index = 0; index < number.length; index += 1) {
    const digit = Number(number[number.length - 1 - index]);
    const doubled = index % 2 === 1 ? digit * 2 : digit;
    sum += doubled > 9 ? doubled - 9 : doubled;
  }
  return sum % 10 === 0;
};

/** Whether `number`, as a person or a form writes one, is a card number: 12 to 19 digits, with spaces or dashes between them. */
export const cardDigits = (number: string): string | null => {
  const digits = number.replace(/[\s-]/g, "");
  return /^[0-9]{12,19}$/.test(digits) && luhn(digits) ? digits : null;
};

/** Whether `fields` is a card a secret keeps: a card number, a name within its length, an expiry month and year or none. */
export const isCard = (fields: CardFields): boolean =>
  cardDigits(fields.number) === fields.number &&
  fields.holder.length <= CARD_HOLDER_MAX &&
  (fields.expiryMonth === "" || /^(0[1-9]|1[0-2])$/.test(fields.expiryMonth)) &&
  (fields.expiryYear === "" || /^20[0-9]{2}$/.test(fields.expiryYear));

/** The networks a card's label names, by how their numbers start. */
const NETWORKS: ReadonlyArray<readonly [RegExp, string]> = [
  [/^4/, "Visa"],
  [/^(5[1-5]|2(2[2-9]|[3-6][0-9]|7[01]|720))/, "Mastercard"],
  [/^3[47]/, "American Express"],
  [/^(6011|65|64[4-9])/, "Discover"],
  [/^3(0[0-5]|[689])/, "Diners Club"],
  [/^35/, "JCB"],
  [/^606282/, "Hipercard"],
];

/** The network a card number is of, by name, or null for one this does not know. */
export const cardNetwork = (number: string): string | null =>
  NETWORKS.find(([starts]) => starts.test(number))?.[1] ?? null;

/**
 * The line a card is named by in the list under a field and in the offer to
 * save one, for the person's own browser alone: its network, its number's
 * last four digits and when it expires ("Visa •••• 1111, 04/29"), as a
 * browser's own list names one; a card of no known network, by its digits
 * alone.
 */
export const cardLabel = (card: CardFields): string => {
  const expiry =
    card.expiryMonth !== "" && card.expiryYear !== ""
      ? `, ${card.expiryMonth}/${card.expiryYear.slice(2)}`
      : "";
  const network = cardNetwork(card.number);
  return `${network === null ? "" : `${network} `}•••• ${card.number.slice(-4)}${expiry}`;
};

/** A card's values, redacted as soon as they are decoded and checked only then (`isCard`). */
export const SavedCard = Schema.Redacted(CardFields).check(
  Schema.makeFilter((value: Redacted.Redacted<CardFields>) => isCard(Redacted.value(value)), {
    expected: "a card number that passes its check, with a name and expiry within their lengths",
  }),
);
export type SavedCard = typeof SavedCard.Type;

/**
 * One value of a secret, as `secrets.reveal` gives it back and a reference can
 * name it: a single value's `value`, or a login's `username`, `password` or
 * `totp` (its base32 key). `address` is an address's values, which
 * `secrets.revealAddress` gives back whole, and `card` a card's, which
 * `secrets.revealCard` does.
 */
export const SecretField = Schema.Literals([
  "value",
  "username",
  "password",
  "totp",
  "address",
  "card",
]);
export type SecretField = typeof SecretField.Type;

/**
 * What a secret is, without a value: a login for some sites, a single value,
 * or an address or a card the person fills forms with (decisions 0144 and
 * 0146). A server sends an address or a card only to a client that asks for
 * that kind (`secrets.list`), since one before it cannot read the kind. A
 * card's kind says nothing of its number.
 */
export const SecretKind = Schema.Union([
  Schema.TaggedStruct("login", {
    origins: LoginOrigins,
    /** Whether it has a one-time code generator. */
    hasTotp: Schema.Boolean,
  }),
  Schema.TaggedStruct("value", {}),
  Schema.TaggedStruct("address", {}),
  Schema.TaggedStruct("card", {}),
]);
export type SecretKind = typeof SecretKind.Type;

/**
 * Which bots may use a secret: every bot, the ones the operator makes later
 * included, or the ones named. A bot that asked for a secret may use it once
 * it is saved; the operator widens that.
 */
export const SecretAccess = Schema.Union([
  Schema.TaggedStruct("every-bot", {}),
  Schema.TaggedStruct("bots", { botIds: Schema.Array(BotId) }),
]);
export type SecretAccess = typeof SecretAccess.Type;

/** Whether `access` lets `botId` use the secret. */
export const accessAllows = (access: SecretAccess, botId: BotId): boolean =>
  access._tag === "every-bot" || access.botIds.includes(botId);

/**
 * Where a bot last used a secret: typed into its browser on a site, or sent
 * to a connector, named as the operator named it.
 */
export const SecretUse = Schema.Union([
  Schema.TaggedStruct("browser", { origin: SiteOrigin }),
  Schema.TaggedStruct("connector", { name: Label }),
]);
export type SecretUse = typeof SecretUse.Type;

/**
 * Whether a login, an address or a card is for the person (decisions 0114,
 * 0144 and 0146):
 * their own browser fills it when they ask, whichever bots `access` names.
 * Left out, it is not, as a server or a client before 0.17 sends it.
 */
export const SecretForYou = Schema.Boolean.pipe(
  Schema.withDecodingDefaultKey(Effect.succeed(false)),
);

/** What a secret says of itself, without a value. */
export const Secret = Schema.Struct({
  id: SecretId,
  name: SecretName,
  kind: SecretKind,
  access: SecretAccess,
  /**
   * A login, an address or a card the person's own browser fills for them,
   * on a desktop, apart from which bots may use it (decisions 0114, 0144 and
   * 0146).
   * Never true of a single value. False from a server before 0.17.
   */
  forYou: SecretForYou,
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
  /** The last time a bot used it, and where. */
  lastUse: Schema.NullOr(Schema.Struct({ at: Schema.DateTimeUtc, botId: BotId, use: SecretUse })),
  /** The last time a value of it was shown, on which device, and which one. */
  lastReveal: Schema.NullOr(
    Schema.Struct({ at: Schema.DateTimeUtc, deviceId: DeviceId, field: SecretField }),
  ),
});
export type Secret = typeof Secret.Type;

/**
 * - `ready`: secrets can be added and used.
 * - `old-vault`: a vault sealed under a master password, from before secrets,
 *   waits for that password. Only a server of 0.12 or earlier says it, and
 *   only that server's own web app takes the password; a later server
 *   refuses to start over such a vault.
 * - `unreadable`: secrets are saved, and the key that opens them is missing
 *   or is another one: its file was deleted or replaced. Nothing in them can
 *   be read until the key is put back, or the operator starts over.
 * - `newer`: a newer release of J3 Bots changed the secrets' file, as before
 *   a rollback to this one, which a rollback does not undo. This release
 *   cannot read it; the release that changed it can.
 */
export const SecretsState = Schema.Literals(["ready", "old-vault", "unreadable", "newer"]);
export type SecretsState = typeof SecretsState.Type;

export const SecretsStatus = Schema.Struct({
  state: SecretsState,
  /**
   * Counts every change to the secrets since the server started, so a client
   * reads `secrets.list` again when it moves.
   */
  revision: NonNegativeInt,
});
export type SecretsStatus = typeof SecretsStatus.Type;

/** A new secret's values, as `secrets.add` takes them. */
export const SecretDraft = Schema.Union([
  Schema.TaggedStruct("login", {
    origins: LoginOrigins,
    username: LoginUsername,
    password: LoginPassword,
    totp: Schema.NullOr(TotpSetup),
  }),
  Schema.TaggedStruct("value", { value: SecretValue }),
  Schema.TaggedStruct("address", { address: SavedAddress }),
  Schema.TaggedStruct("card", { card: SavedCard }),
]);
export type SecretDraft = typeof SecretDraft.Type;

/**
 * What `secrets.update` changes. Fields left out keep their value; `totp:
 * null` removes a login's one-time codes. A field of one kind on a secret of
 * another, a login's on a single value or `address` on a login, is refused.
 */
export const SecretChanges = Schema.Struct({
  name: Schema.optionalKey(SecretName),
  origins: Schema.optionalKey(LoginOrigins),
  username: Schema.optionalKey(LoginUsername),
  password: Schema.optionalKey(LoginPassword),
  totp: Schema.optionalKey(Schema.NullOr(TotpSetup)),
  value: Schema.optionalKey(SecretValue),
  address: Schema.optionalKey(SavedAddress),
  card: Schema.optionalKey(SavedCard),
});
export type SecretChanges = typeof SecretChanges.Type;

/** The most logins `secrets.matchLogins` compares at once. */
export const MAX_LOGIN_MATCHES = 2_000;

/** A login to compare with the saved ones: the site it is for, its user name and its password. */
export const LoginCandidate = Schema.Struct({
  origin: SiteOrigin,
  username: LoginUsername,
  password: LoginPassword,
});
export type LoginCandidate = typeof LoginCandidate.Type;

/**
 * How a login stands against the saved ones, as `secrets.matchLogins` tells:
 * `same` when a saved login for its site has its user name and its password,
 * `changed` when one has its user name and another password, and `new` when
 * none for its site has its user name.
 */
export const LoginMatch = Schema.Union([
  Schema.TaggedStruct("same", { id: SecretId }),
  Schema.TaggedStruct("changed", { id: SecretId }),
  Schema.TaggedStruct("new", {}),
]);
export type LoginMatch = typeof LoginMatch.Type;

/** A TOTP code now, and when it stops being valid. */
export const TotpPreview = Schema.Struct({
  code: Schema.Redacted(Schema.String),
  validUntil: Schema.DateTimeUtc,
});
export type TotpPreview = typeof TotpPreview.Type;

// ---------------------------------------------------------------------------
// Filling a saved login into a bot's browser tab (docs/architecture/server.md,
// "Filling a login"). The bot names the login and the field; the server types
// the value into the bot's tab while it holds the tab, and the bot learns only
// how it went. Nothing below carries a value.
// ---------------------------------------------------------------------------

/** The value of a login a fill types. */
export const FillField = Schema.Literals(["username", "password", "totp"]);
export type FillField = typeof FillField.Type;

/**
 * Why a fill did not finish. With every reason but `unavailable`, nothing was
 * typed.
 *
 * - `no-access`: the bot's browser is off.
 * - `unknown-login`: no login of that name may be used by this bot.
 * - `no-value`: the login has no such value: no user name, or no one-time code.
 * - `no-tab`: the bot has no tab open.
 * - `held`: a person holds the tab.
 * - `loading`: the page was still loading.
 * - `insecure`: the page is plain `http:` on another computer.
 * - `origin`: the page's origin is none of the login's.
 * - `field`: the focus is not on a field that takes this value in the page's
 *   top frame: a text area, a search box, an editable element, a field that
 *   is hidden, or one inside an embedded frame.
 * - `navigated`: the page changed while the server held the tab.
 * - `refused-before`: a fill was refused on this tab earlier in this turn.
 * - `stopped`: the bot's turn was stopped or ended before anything was typed.
 * - `unavailable`: the browser or the secrets could not be reached, or the
 *   browser did not confirm that it ran the typing.
 */
export const FillRefusal = Schema.Literals([
  "no-access",
  "unknown-login",
  "no-value",
  "no-tab",
  "held",
  "loading",
  "insecure",
  "origin",
  "field",
  "navigated",
  "refused-before",
  "stopped",
  "unavailable",
]);
export type FillRefusal = typeof FillRefusal.Type;

/**
 * How a fill went: typed (`submitted` when the server also pressed Enter,
 * which it always does after a password), or refused.
 */
export const FillOutcome = Schema.Union([
  Schema.TaggedStruct("filled", { submitted: Schema.Boolean }),
  Schema.TaggedStruct("refused", { reason: FillRefusal }),
]);
export type FillOutcome = typeof FillOutcome.Type;

// ---------------------------------------------------------------------------
// The person's logins (decision 0114): saved from and filled into a
// desktop's tab for the person. Nothing below carries a value either.
// ---------------------------------------------------------------------------

/** The sign-in fields a login for the person went into. */
export const LoginFillFields = Schema.Literals(["username", "password", "both"]);
export type LoginFillFields = typeof LoginFillFields.Type;

/**
 * Why a login was not filled for the person.
 *
 * - `origin`: the tab's page is not at one of the login's origins, or not
 *   at an `http:` or `https:` page at all.
 * - `insecure`: the page is plain `http:` on another computer.
 * - `loading`: the page has not finished loading.
 * - `navigated`: the page moved on between the server's check and the fill.
 * - `field`: the page shows no sign-in field to take the login.
 * - `held`: a person on another device is using the tab.
 * - `bots`: a bot the login does not allow is on the tab, and could read
 *   what its page shows.
 */
export const PersonFillRefusal = Schema.Literals([
  "origin",
  "insecure",
  "loading",
  "navigated",
  "field",
  "held",
  "bots",
]);
export type PersonFillRefusal = typeof PersonFillRefusal.Type;

/** How filling a login for the person went (`secrets.fillTab`). */
export const PersonFillOutcome = Schema.Union([
  Schema.TaggedStruct("filled", { fields: LoginFillFields }),
  Schema.TaggedStruct("refused", { reason: PersonFillRefusal }),
]);
export type PersonFillOutcome = typeof PersonFillOutcome.Type;

/**
 * How signing in for the person with a saved login went, where a site asks
 * over HTTP (`secrets.signInTab`, decision 0162). `origin`: the site asking
 * is not one of the login's. `insecure`: it is a plain `http:` site off the
 * computer. `held`: a person on another device holds the tab. `gone`: the
 * site no longer asks.
 */
export const PersonSignInOutcome = Schema.Union([
  Schema.TaggedStruct("signedIn", {}),
  Schema.TaggedStruct("refused", {
    reason: Schema.Literals(["origin", "insecure", "held", "gone"]),
  }),
]);
export type PersonSignInOutcome = typeof PersonSignInOutcome.Type;

/**
 * A login for the person on a tab's page, as the key in the desktop's
 * address bar names it (`secrets.accountsForTab`): by its user name, as any
 * browser's list of saved logins does, empty for a login with none. Never
 * its password.
 */
export const LoginAccount = Schema.Struct({ id: SecretId, username: Schema.String });
export type LoginAccount = typeof LoginAccount.Type;

/**
 * How a login the person sent stands against the saved ones, for the offer
 * to save it (`secrets.matchOffer`): a login of the site with its user name
 * and password (`same`, so nothing is offered), with another password
 * (`changed`, an update is offered), or none with its user name (`new`).
 */
export const LoginOfferMatch = Schema.Literals(["new", "changed", "same"]);
export type LoginOfferMatch = typeof LoginOfferMatch.Type;

/**
 * What saving a login the person sent did (`secrets.saveFromTab`): a new
 * login, a password given to the one with that user name, or nothing, as
 * one had both already.
 */
export const LoginSaveOutcome = Schema.Literals(["added", "updated", "unchanged"]);
export type LoginSaveOutcome = typeof LoginSaveOutcome.Type;

// ---------------------------------------------------------------------------
// Password Checkup (decision 0176): which logins have a password found in a
// data breach, a weak one, or one a login of another site has too. Nothing
// below carries a value.
// ---------------------------------------------------------------------------

/**
 * How one login stands in Password Checkup (`secrets.checkup`):
 *
 * - `leak`: whether its password was found in a data breach, and when that
 *   was checked; null when it was not checked since the password was saved,
 *   the check could not be made, or leak detection is off;
 * - `weak`: its password is easy to guess;
 * - `reused`: a login that shares none of its sites has the same password.
 */
export const LoginCheckup = Schema.Struct({
  id: SecretId,
  leak: Schema.NullOr(Schema.Struct({ leaked: Schema.Boolean, checkedAt: Schema.DateTimeUtc })),
  weak: Schema.Boolean,
  reused: Schema.Boolean,
});
export type LoginCheckup = typeof LoginCheckup.Type;

/** Password Checkup over every login, in their names' order. */
export const CheckupReport = Schema.Struct({ logins: Schema.Array(LoginCheckup) });
export type CheckupReport = typeof CheckupReport.Type;

/**
 * Whether the password of a login the person just signed in with was found
 * in a data breach (`secrets.checkOffer`): `unknown` when it was not checked,
 * because leak detection is off or the service could not be asked, which is
 * never taken as safe.
 */
export const OfferLeak = Schema.Literals(["leaked", "safe", "unknown"]);
export type OfferLeak = typeof OfferLeak.Type;

/** A refusal's reason as a client receives it: one added after this build decodes as `unknown`. */
const ReceivedFillOutcome = Schema.Union([
  Schema.TaggedStruct("filled", { submitted: Schema.Boolean }),
  Schema.TaggedStruct("refused", { reason: OpenLiterals(FillRefusal.literals) }),
]);

/**
 * One fill, as the work fold shows it (`WorkStep.fill`). The origin is the
 * page's as the server checked it, in ASCII, so a lookalike name shows as
 * its punycode.
 */
export const CredentialFill = Schema.Struct({
  /** The login's name, as the bot asked for it. */
  name: Label,
  /** The login filled or refused, or null when none answered to the name. */
  secretId: Schema.NullOr(SecretId),
  field: FillField,
  /** The page's origin, or null when there was no tab or its page has no `http:` or `https:` origin. */
  origin: Schema.NullOr(SiteOrigin),
  outcome: ReceivedFillOutcome,
});
export type CredentialFill = typeof CredentialFill.Type;

// ---------------------------------------------------------------------------
// Filling forms (decisions 0144 and 0146): the person's addresses and cards,
// saved from and filled into a desktop's tab, and a bot's fill of a saved one
// into its tab by reference. Nothing below carries a value but an address's
// or a card's label, which the person's own browser shows them.
// ---------------------------------------------------------------------------

/** The kinds of secret a form is filled with. */
export const FormKind = Schema.Literals(["address", "card"]);
export type FormKind = typeof FormKind.Type;

/** What a form is filled with, and what one the person sent holds: a saved address's values, or a card's. */
export const FormValues = Schema.Union([
  Schema.TaggedStruct("address", { address: SavedAddress }),
  Schema.TaggedStruct("card", { card: SavedCard }),
]);
export type FormValues = typeof FormValues.Type;

/**
 * A saved address or card the person can fill a form with, as the list
 * under a field names it (`secrets.autofillForTab`): its id and a line of its
 * own values ("Ana Souza, 12 Example Street", "Visa •••• 1111, 04/29"),
 * opened for the person's own browser to show them, as a login's user name
 * is.
 */
export const AutofillEntry = Schema.Struct({
  id: SecretId,
  label: Schema.String.check(Schema.isMaxLength(300)),
});
export type AutofillEntry = typeof AutofillEntry.Type;

/**
 * Why a saved address or card was not filled for the person.
 *
 * - `origin`: the tab's page is not an `http:` or `https:` page.
 * - `insecure`: the page is plain `http:` on another computer.
 * - `loading`: the page has not finished loading.
 * - `navigated`: the page moved on between the server's check and the fill.
 * - `field`: the field the person asked from is gone, or its form has no
 *   field it fills.
 * - `held`: a person on another device is using the tab.
 * - `bots`: a bot the address or card does not allow is on the tab, and
 *   could read what its page shows.
 * - `declined`: the person did not confirm filling a card on the computer
 *   the tab is on.
 */
export const PersonFormRefusal = Schema.Literals([
  "origin",
  "insecure",
  "loading",
  "navigated",
  "field",
  "held",
  "bots",
  "declined",
]);
export type PersonFormRefusal = typeof PersonFormRefusal.Type;

/** How filling a saved address or card for the person went (`secrets.fillFormTab`): how many fields took a value. */
export const PersonFormOutcome = Schema.Union([
  Schema.TaggedStruct("filled", { fields: PositiveInt }),
  Schema.TaggedStruct("refused", { reason: PersonFormRefusal }),
]);
export type PersonFormOutcome = typeof PersonFormOutcome.Type;

/**
 * How an address or a card the person sent in a form stands against the saved ones,
 * for the offer to save it (`secrets.matchFormOffer`): one saved already
 * with the same values (`same`, so nothing is offered), or none (`new`).
 */
export const FormOfferMatch = Schema.Literals(["new", "same"]);
export type FormOfferMatch = typeof FormOfferMatch.Type;

/** What saving an address or a card the person sent did (`secrets.saveFormFromTab`): a new one, or nothing, as one had it already. */
export const FormSaveOutcome = Schema.Literals(["added", "unchanged"]);
export type FormSaveOutcome = typeof FormSaveOutcome.Type;

/** The most addresses one `secrets.importAddresses` saves. */
export const MAX_IMPORTED_ADDRESSES = 500;

/** An address brought in from another browser, as `secrets.importAddresses` saves it: under `id`. */
export const ImportedAddress = Schema.Struct({ id: SecretId, address: SavedAddress });
export type ImportedAddress = typeof ImportedAddress.Type;

/** What `secrets.importAddresses` did: the addresses it saved, and the ones a saved address held already. */
export const AddressesImported = Schema.Struct({
  added: NonNegativeInt,
  unchanged: NonNegativeInt,
});
export type AddressesImported = typeof AddressesImported.Type;

/** The most cards one `secrets.importCards` saves. */
export const MAX_IMPORTED_CARDS = 100;

/** A card brought in from another browser, as `secrets.importCards` saves it: under `id`. */
export const ImportedCard = Schema.Struct({ id: SecretId, card: SavedCard });
export type ImportedCard = typeof ImportedCard.Type;

/**
 * Why a bot's fill of a saved address or card did not finish. With every reason but
 * `unavailable`, nothing was filled.
 *
 * - `no-access`: the bot's browser is off.
 * - `unknown-secret`: no address or card of that name may be used by this bot.
 * - `no-tab`: the bot has no tab open.
 * - `held`: a person holds the tab.
 * - `bots`: another bot is on the tab, used it in the last 30 minutes, and
 *   may not use the secret: it could read it back from the page's fields.
 * - `loading`: the page was still loading.
 * - `insecure`: the page is plain `http:` on another computer.
 * - `origin`: the page is not an `http:` or `https:` page.
 * - `field`: the focus is not on a field of the page's top frame that the
 *   address or card fills.
 * - `navigated`: the page changed while the server held the tab.
 * - `refused-before`: a fill was refused on this tab earlier in this turn.
 * - `stopped`: the bot's turn was stopped or ended before anything was filled.
 * - `unavailable`: the browser or the secrets could not be reached, or the
 *   browser did not confirm that it filled.
 */
export const FormFillRefusal = Schema.Literals([
  "no-access",
  "unknown-secret",
  "no-tab",
  "held",
  "bots",
  "loading",
  "insecure",
  "origin",
  "field",
  "navigated",
  "refused-before",
  "stopped",
  "unavailable",
]);
export type FormFillRefusal = typeof FormFillRefusal.Type;

/** How a bot's fill of a saved address or card went: how many fields took a value, or why none did. */
export const FormFillOutcome = Schema.Union([
  Schema.TaggedStruct("filled", { fields: PositiveInt }),
  Schema.TaggedStruct("refused", { reason: FormFillRefusal }),
]);
export type FormFillOutcome = typeof FormFillOutcome.Type;

/**
 * One fill of a saved address or card by a bot, as the work fold shows it
 * (`WorkStep.formFill`). The origin is the page's as the server checked it,
 * in ASCII. A refusal's reason added after this build decodes as `unknown`.
 */
export const FormFill = Schema.Struct({
  /** The address's or card's name, as the bot asked for it. */
  name: Label,
  /** The address or card filled or refused, or null when none answered to the name. */
  secretId: Schema.NullOr(SecretId),
  kind: OpenLiterals(FormKind.literals),
  /** The page's origin, or null when there was no tab or its page has no `http:` or `https:` origin. */
  origin: Schema.NullOr(SiteOrigin),
  outcome: Schema.Union([
    Schema.TaggedStruct("filled", { fields: PositiveInt }),
    Schema.TaggedStruct("refused", { reason: OpenLiterals(FormFillRefusal.literals) }),
  ]),
});
export type FormFill = typeof FormFill.Type;
