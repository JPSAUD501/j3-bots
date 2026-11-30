// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  ADDRESS_FIELDS,
  type AddressFields,
  addressLabel,
  type CardFields,
  cardLabel,
  cardNetwork,
  type FormValues,
} from "@j3-bots/contracts";
import * as Redacted from "effect/Redacted";

// What the server says of an address or a card without showing it whole
// (decisions 0144 and 0146): the name a new one is saved under, the line the
// person's own browser names it by, and whether a form sent holds one saved
// already.

/** A field as two addresses compare it: spaces run together, no case. */
const plain = (text: string) => text.trim().replace(/\s+/g, " ").toLocaleLowerCase();

/** The street's first line. */
const firstLine = (street: string) =>
  street
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line !== "") ?? "";

/** `text` made a secret's name: lowercase words of ASCII letters and digits, joined by dashes. */
const slug = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 56)
    .replace(/-+$/, "");

/** What a new address's name starts from: its street's first line, made a secret's name, or `address`. */
const addressNameBase = (address: AddressFields): string =>
  slug(firstLine(address.streetAddress)) || "address";

/**
 * Whether `saved` holds everything `sent` gives: a form that asks for less
 * than an address keeps, sent with that address's values, is no new one.
 */
const addressCovers = (saved: AddressFields, sent: AddressFields): boolean =>
  ADDRESS_FIELDS.every((key) => plain(sent[key]) === "" || plain(sent[key]) === plain(saved[key]));

/**
 * What a new card's name starts from: its network, made a secret's name, or
 * `card`. Never a digit of its number: a bot reads the names.
 */
const cardNameBase = (card: CardFields): string => slug(cardNetwork(card.number) ?? "") || "card";

/** Whether `saved` is the card `sent` is, holding everything it gives: the same number, and its name and expiry where `sent` has them. */
const cardCovers = (saved: CardFields, sent: CardFields): boolean =>
  saved.number === sent.number &&
  (["holder", "expiryMonth", "expiryYear"] as const).every(
    (key) => plain(sent[key]) === "" || plain(sent[key]) === plain(saved[key]),
  );

/** Whether `saved` holds everything `sent` gives, for two of the same kind. */
export const formCovers = (saved: FormValues, sent: FormValues): boolean => {
  switch (sent._tag) {
    case "address":
      return (
        saved._tag === "address" &&
        addressCovers(Redacted.value(saved.address), Redacted.value(sent.address))
      );
    case "card":
      return (
        saved._tag === "card" && cardCovers(Redacted.value(saved.card), Redacted.value(sent.card))
      );
  }
};

/** What a new address's or card's name starts from. */
export const formNameBase = (values: FormValues): string =>
  values._tag === "address"
    ? addressNameBase(Redacted.value(values.address))
    : cardNameBase(Redacted.value(values.card));

/** The line the person's own browser names an address or a card by. */
export const formLabel = (values: FormValues): string =>
  values._tag === "address"
    ? addressLabel(Redacted.value(values.address))
    : cardLabel(Redacted.value(values.card));
