// SPDX-License-Identifier: AGPL-3.0-or-later
import type { AskedValues, NewSecret } from "@j3-bots/client-runtime";
import { typedOrigins } from "@j3-bots/client-runtime/presentation";
import {
  type AddressFields,
  type BotId,
  cardDigits,
  type LoginOrigins,
  type SecretAccess,
  type SecretAskEntry,
  type SecretAskValue,
  SecretChanges,
  SecretDraft,
  SecretName,
  type SecretRequestFieldId,
  SecretValue,
  SavedAddress,
  SavedCard,
} from "@j3-bots/contracts";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

const decodeName = Schema.decodeUnknownOption(SecretName);
const decodeDraft = Schema.decodeUnknownOption(SecretDraft);
const decodeChanges = Schema.decodeUnknownOption(SecretChanges);
const decodeValue = Schema.decodeUnknownOption(SecretValue);
const decodeAddress = Schema.decodeUnknownOption(SavedAddress);
const decodeCard = Schema.decodeUnknownOption(SavedCard);

/** A secret's name as typed, as the contract takes it; none when it breaks the name's rules. */
const typedName = (typed: string): Option.Option<SecretName> => decodeName(typed.trim());

/** A one-time code key as typed: none when the field is empty. */
const typedTotp = (typed: string): Redacted.Redacted<string> | null =>
  typed.trim() === "" ? null : Redacted.make(typed.trim());

/** What the operator typed for a login. */
interface TypedLogin {
  readonly username: string;
  readonly password: string;
  readonly totp: string;
}

/** Why what was typed is not a secret yet, by the field that says so. */
export type DraftProblem =
  | "name"
  | "sites"
  | "password"
  | "value"
  | "address"
  | "cardNumber"
  | "expiry";

export type Drafted<A> =
  | { readonly _tag: "ready"; readonly value: A }
  | { readonly _tag: "invalid"; readonly problem: DraftProblem };

const invalid = (problem: DraftProblem): Drafted<never> => ({ _tag: "invalid", problem });

/**
 * What the contract made of the typed values, or `problem` when it refused
 * them. The fields take no more than the contract does, so what is left to
 * refuse is the field `problem` names.
 */
const decoded = <A>(found: Option.Option<A>, problem: DraftProblem): Drafted<A> =>
  Option.match(found, {
    onSome: (value) => ({ _tag: "ready", value }),
    onNone: () => invalid(problem),
  });

/** A login's values for `origins`, as `secrets.add` takes them. */
const loginDraft = (origins: LoginOrigins, typed: TypedLogin): Drafted<SecretDraft> =>
  typed.password === ""
    ? invalid("password")
    : decoded(
        decodeDraft({
          _tag: "login",
          origins,
          username: Redacted.make(typed.username),
          password: Redacted.make(typed.password),
          totp: typedTotp(typed.totp),
        }),
        "password",
      );

/** A single value, as `secrets.add` takes it. Space around a pasted token is never part of it. */
const valueDraft = (typed: string): Drafted<SecretDraft> =>
  typed.trim() === ""
    ? invalid("value")
    : decoded(decodeDraft({ _tag: "value", value: Redacted.make(typed.trim()) }), "value");

/**
 * Which bots may use a secret a bot asked for: every bot, or only the bot
 * that asked, which the server lets in either way.
 */
const askAccess = (everyBot: boolean, asker: BotId): SecretAccess =>
  everyBot ? { _tag: "every-bot" } : { _tag: "bots", botIds: [asker] };

/** What the operator typed into a bot's ask: a login's values, or a single value. */
export interface TypedAsk extends TypedLogin {
  readonly value: string;
}

/**
 * The secret a bot's ask saves: under the name the bot asked for, a login for
 * the site it named or a single value, for the bot that asked, or every bot.
 */
export const askedSecret = (
  entry: SecretAskEntry,
  typed: TypedAsk,
  everyBot: boolean,
): Drafted<NewSecret> => {
  // A save-login card from before secrets may carry a name no secret takes.
  const name = typedName(entry.name);
  if (Option.isNone(name)) return invalid("name");
  const draft =
    entry.secret._tag === "login"
      ? loginDraft([entry.secret.origin], typed)
      : valueDraft(typed.value);
  return draft._tag === "invalid"
    ? draft
    : {
        _tag: "ready",
        value: {
          name: name.value,
          draft: draft.value,
          access: askAccess(everyBot, entry.author.botId),
        },
      };
};

/** Why the values typed into an ask for several are not ready: a name no secret takes, or a value left out. */
export type AskedValuesProblem =
  | { readonly _tag: "name" }
  | { readonly _tag: "value"; readonly field: SecretRequestFieldId };

/**
 * The values a bot's ask for several saves, each under the name the bot
 * asked for it by, for the bot that asked, or every bot. `typed` holds what
 * the operator typed, by field; space around a pasted value is never part
 * of it. Every value is asked for: the first left out is the problem.
 */
export const askedValues = (
  entry: SecretAskEntry,
  asked: ReadonlyArray<SecretAskValue>,
  typed: ReadonlyMap<SecretRequestFieldId, string>,
  everyBot: boolean,
):
  | { readonly _tag: "ready"; readonly value: AskedValues }
  | { readonly _tag: "invalid"; readonly problem: AskedValuesProblem } => {
  const values: Array<AskedValues["values"][number]> = [];
  for (const each of asked) {
    const name = typedName(each.name);
    if (Option.isNone(name)) return { _tag: "invalid", problem: { _tag: "name" } };
    const value = decodeValue(Redacted.make((typed.get(each.id) ?? "").trim()));
    if (Option.isNone(value)) {
      return { _tag: "invalid", problem: { _tag: "value", field: each.id } };
    }
    values.push({ field: each.id, name: name.value, value: value.value });
  }
  return {
    _tag: "ready",
    value: { request: entry.id, access: askAccess(everyBot, entry.author.botId), values },
  };
};

/** What the editor of a secret typed. Editing, empty values keep what the secret has. */
export interface TypedSecret {
  readonly name: string;
  readonly sites: string;
  readonly username: string;
  readonly password: string;
  readonly totp: string;
  readonly removeTotp: boolean;
  readonly value: string;
}

/** A secret the operator adds: a login (`login`) or a single value, for the bots of `access`. */
export const newSecret = (
  login: boolean,
  typed: TypedSecret,
  access: SecretAccess,
): Drafted<NewSecret> => {
  const name = typedName(typed.name);
  if (Option.isNone(name)) return invalid("name");
  let draft: Drafted<SecretDraft>;
  if (login) {
    const origins = typedOrigins(typed.sites);
    if (Option.isNone(origins)) return invalid("sites");
    draft = loginDraft(origins.value, typed);
  } else {
    draft = valueDraft(typed.value);
  }
  return draft._tag === "invalid"
    ? draft
    : { _tag: "ready", value: { name: name.value, draft: draft.value, access } };
};

/** The changes an edit makes to a login (`login`) or a single value, as `secrets.update` takes them. */
export const editChanges = (login: boolean, typed: TypedSecret): Drafted<SecretChanges> => {
  const name = typedName(typed.name);
  if (Option.isNone(name)) return invalid("name");
  if (!login) {
    return decoded(
      decodeChanges({
        name: name.value,
        ...(typed.value.trim() === "" ? {} : { value: Redacted.make(typed.value.trim()) }),
      }),
      "value",
    );
  }
  const origins = typedOrigins(typed.sites);
  if (Option.isNone(origins)) return invalid("sites");
  const totp = typedTotp(typed.totp);
  return decoded(
    decodeChanges({
      name: name.value,
      origins: origins.value,
      ...(typed.username === "" ? {} : { username: Redacted.make(typed.username) }),
      ...(typed.password === "" ? {} : { password: Redacted.make(typed.password) }),
      ...(typed.removeTotp ? { totp: null } : totp === null ? {} : { totp }),
    }),
    "password",
  );
};

/**
 * An address as typed, as a secret keeps it: space around each field is
 * never part of it, nor are the street's empty lines. None when it has no
 * field at all.
 */
const typedAddress = (typed: AddressFields): Option.Option<SavedAddress> =>
  decodeAddress(
    Redacted.make({
      name: typed.name.trim(),
      organization: typed.organization.trim(),
      streetAddress: typed.streetAddress
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line !== "")
        .join("\n"),
      neighborhood: typed.neighborhood.trim(),
      city: typed.city.trim(),
      region: typed.region.trim(),
      postalCode: typed.postalCode.trim(),
      country: typed.country,
      phone: typed.phone.trim(),
      email: typed.email.trim(),
    }),
  );

/**
 * An address the person adds, for the bots of `access`, and filled for them
 * in the desktop's browser when `forYou`.
 */
export const newAddress = (
  typedNameText: string,
  typed: AddressFields,
  access: SecretAccess,
  forYou: boolean,
): Drafted<NewSecret> => {
  const name = typedName(typedNameText);
  if (Option.isNone(name)) return invalid("name");
  const address = typedAddress(typed);
  if (Option.isNone(address)) return invalid("address");
  return {
    _tag: "ready",
    value: { name: name.value, draft: { _tag: "address", address: address.value }, access, forYou },
  };
};

/** The changes an edit makes to an address: its name, and its fields whole, as `secrets.update` takes them. */
export const addressChanges = (
  typedNameText: string,
  typed: AddressFields,
): Drafted<SecretChanges> => {
  const name = typedName(typedNameText);
  if (Option.isNone(name)) return invalid("name");
  const address = typedAddress(typed);
  if (Option.isNone(address)) return invalid("address");
  return decoded(decodeChanges({ name: name.value, address: address.value }), "address");
};

/** What the person typed for a card: its number, the name on it, and when it expires as "MM/YY". */
export interface TypedCard {
  readonly number: string;
  readonly holder: string;
  readonly expiry: string;
}

/** A card's expiry as the person reads it on the card: "MM/YY", or nothing. */
export const expiryText = (month: string, year: string): string =>
  month === "" || year === "" ? "" : `${month}/${year.slice(2)}`;

/**
 * An expiry as typed, "MM/YY" or "MM/YYYY", as a card keeps it: its month
 * in two digits and its year in four; both empty when nothing was typed.
 * None when it is not a month and a year.
 */
const typedExpiry = (
  typed: string,
): Option.Option<{ readonly expiryMonth: string; readonly expiryYear: string }> => {
  const text = typed.trim();
  if (text === "") return Option.some({ expiryMonth: "", expiryYear: "" });
  const found = /^(\d{1,2})\s*\/\s*(\d{2}|\d{4})$/.exec(text);
  const month = found?.[1];
  const year = found?.[2];
  if (month === undefined || year === undefined) return Option.none();
  return Option.some({
    expiryMonth: month.padStart(2, "0"),
    expiryYear: year.length === 2 ? `20${year}` : year,
  });
};

/** A card as typed, as a secret keeps it: its number's digits alone, and no space around the name. */
const typedCard = (typed: TypedCard): Drafted<SavedCard> => {
  const number = cardDigits(typed.number);
  if (number === null) return invalid("cardNumber");
  const expiry = typedExpiry(typed.expiry);
  if (Option.isNone(expiry)) return invalid("expiry");
  return decoded(
    decodeCard(Redacted.make({ number, holder: typed.holder.trim(), ...expiry.value })),
    "expiry",
  );
};

/**
 * A card the person adds, for the bots of `access`, and filled for them in
 * the desktop's browser when `forYou`. Its security code is never asked for.
 */
export const newCard = (
  typedNameText: string,
  typed: TypedCard,
  access: SecretAccess,
  forYou: boolean,
): Drafted<NewSecret> => {
  const name = typedName(typedNameText);
  if (Option.isNone(name)) return invalid("name");
  const card = typedCard(typed);
  if (card._tag === "invalid") return card;
  return {
    _tag: "ready",
    value: { name: name.value, draft: { _tag: "card", card: card.value }, access, forYou },
  };
};

/** The changes an edit makes to a card: its name, and its fields whole, as `secrets.update` takes them. */
export const cardChanges = (typedNameText: string, typed: TypedCard): Drafted<SecretChanges> => {
  const name = typedName(typedNameText);
  if (Option.isNone(name)) return invalid("name");
  const card = typedCard(typed);
  if (card._tag === "invalid") return card;
  return decoded(decodeChanges({ name: name.value, card: card.value }), "cardNumber");
};
