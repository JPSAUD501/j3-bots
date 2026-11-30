// SPDX-License-Identifier: AGPL-3.0-or-later
import { ADDRESS_FIELDS, type AddressFields } from "@j3-bots/contracts";

// What the server says of an address without showing it whole
// (decision 0144): the name a new one is saved under, and whether a form
// sent holds one saved already.

/** A field as two addresses compare it: spaces run together, no case. */
const plain = (text: string) => text.trim().replace(/\s+/g, " ").toLocaleLowerCase();

/** The street's first line. */
const firstLine = (street: string) =>
  street
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line !== "") ?? "";

/** What a new address's name starts from: its street's first line, made a secret's name, or `address`. */
export const addressNameBase = (address: AddressFields): string =>
  firstLine(address.streetAddress)
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 56)
    .replace(/-+$/, "") || "address";

/**
 * Whether `saved` holds everything `sent` gives: a form that asks for less
 * than an address keeps, sent with that address's values, is no new one.
 */
export const addressCovers = (saved: AddressFields, sent: AddressFields): boolean =>
  ADDRESS_FIELDS.every((key) => plain(sent[key]) === "" || plain(sent[key]) === plain(saved[key]));
